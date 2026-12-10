// KEA backend: the API behind the website and the admin console.
// Contracts: ../web/API_CONTRACT.md (public, voting) and ../web/ADMIN_API_CONTRACT.md (admin).
package main

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

type Config struct {
	Addr               string
	DatabaseURL        string
	SiteURL            string // the website, e.g. http://localhost:3100
	APIPublicURL       string // where browsers reach this API (for Google's redirect), e.g. http://localhost:3100/api/v1
	Production         bool
	CookieSecure       bool
	GoogleClientID     string
	GoogleClientSecret string
	GoogleIssuer       string // OpenID Connect issuer; always Google's outside tests
	ClientIPHeader     string // header the edge proxy sets to the visitor's IP, e.g. CF-Connecting-IP
	DBMaxConns         int32
	StatementTimeout   string        // per SQL statement, e.g. 5s
	RequestTimeout     time.Duration // per API request (live streams and exports excepted)
	StreamInterval     time.Duration // how often live results are read and pushed
	MaxStreams         int           // live results connections per instance
	DevVoterLogin      bool          // local only: sign in a test voter without Google
	UploadDir          string
	FilesBaseURL       string // URL prefix for uploaded files
	SMTPAddr           string // host:port; empty logs emails instead of sending
	SMTPUser           string
	SMTPPass           string
	MailFrom           string
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// loadDotEnv reads KEY=value lines from .env without overriding variables already set.
func envInt(key string, fallback int) int {
	if v, err := strconv.Atoi(env(key, "")); err == nil && v > 0 {
		return v
	}
	return fallback
}

func loadDotEnv(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if _, set := os.LookupEnv(key); !set {
			_ = os.Setenv(key, strings.Trim(strings.TrimSpace(value), `"'`))
		}
	}
}

func loadConfig() Config {
	loadDotEnv(".env")
	production := env("APP_ENV", "development") == "production"
	site := strings.TrimRight(env("SITE_URL", "http://localhost:3100"), "/")
	c := Config{
		Addr:               env("ADDR", ":8080"),
		DatabaseURL:        env("DATABASE_URL", "postgres://localhost:5432/kea?sslmode=disable"),
		SiteURL:            site,
		APIPublicURL:       strings.TrimRight(env("API_PUBLIC_URL", site+"/api/v1"), "/"),
		Production:         production,
		CookieSecure:       env("COOKIE_SECURE", map[bool]string{true: "true", false: "false"}[production]) == "true",
		GoogleClientID:     env("GOOGLE_CLIENT_ID", ""),
		GoogleClientSecret: env("GOOGLE_CLIENT_SECRET", ""),
		GoogleIssuer:       googleIssuer,
		ClientIPHeader:     env("CLIENT_IP_HEADER", ""),
		DBMaxConns:         int32(envInt("DB_MAX_CONNS", 20)),
		StatementTimeout:   env("DB_STATEMENT_TIMEOUT", "5s"),
		RequestTimeout:     time.Duration(envInt("REQUEST_TIMEOUT_SECONDS", 10)) * time.Second,
		StreamInterval:     time.Duration(envInt("LIVE_RESULTS_INTERVAL_SECONDS", 2)) * time.Second,
		MaxStreams:         envInt("LIVE_RESULTS_MAX_CONNECTIONS", 10000),
		DevVoterLogin:      !production && env("DEV_VOTER_LOGIN", "false") == "true",
		UploadDir:          env("UPLOAD_DIR", "./uploads"),
		FilesBaseURL:       strings.TrimRight(env("FILES_BASE_URL", "/api/v1/files"), "/"),
		SMTPAddr:           env("SMTP_ADDR", ""),
		SMTPUser:           env("SMTP_USER", ""),
		SMTPPass:           env("SMTP_PASS", ""),
		MailFrom:           env("MAIL_FROM", "KEA <no-reply@localhost>"),
	}
	return c
}

type App struct {
	cfg     Config
	db      *pgxpool.Pool
	limiter *rateLimiter
	images  *imagePipeline
	oidc    oidcCache
	tallies *tallyHub
}

func main() {
	cfg := loadConfig()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	configurePool(poolCfg, cfg)
	db, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	defer db.Close()
	if err := db.Ping(ctx); err != nil {
		log.Fatalf("database: %v (is PostgreSQL running and does the database exist?)", err)
	}
	if err := migrate(ctx, db); err != nil {
		log.Fatalf("migrations: %v", err)
	}
	app := &App{cfg: cfg, db: db, limiter: newRateLimiter(), images: newImagePipeline()}
	if err := app.bootstrapSuperAdmin(ctx); err != nil {
		log.Fatalf("super admin: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(cfg.UploadDir, processingDir), 0o755); err != nil {
		log.Fatalf("uploads: %v", err)
	}
	app.resumeUploads(ctx)
	go app.cleanupLoop(ctx)

	server := &http.Server{Addr: cfg.Addr, Handler: app.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       2 * time.Minute, // a 15 MB photo over a slow mobile link
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    64 << 10,
		// No WriteTimeout: live results are a long-lived stream. Each request has its own deadline instead.
	}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		// Live results streams never finish on their own: end them, then wait for normal requests.
		app.tallies.shutdown()
		_ = server.Shutdown(shutdown)
	}()
	if cfg.Production && cfg.ClientIPHeader == "" {
		log.Printf("warning: CLIENT_IP_HEADER is not set, so per-IP rate limits (admin sign-in, forms) are shared by all visitors behind the website proxy")
	}
	log.Printf("KEA API listening on %s (site %s, google sign-in %v, dev voter login %v)", cfg.Addr, cfg.SiteURL, cfg.GoogleClientID != "", cfg.DevVoterLogin)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// configurePool sets the pool size and the database-side limits on every connection: a statement that
// runs too long, a lock waited on too long, or a transaction left open is stopped by PostgreSQL itself,
// so one slow request cannot hold a connection for ever.
func configurePool(p *pgxpool.Config, cfg Config) {
	p.ConnConfig.RuntimeParams["timezone"] = "UTC" // JSON timestamps come out in UTC
	if cfg.StatementTimeout != "" {
		p.ConnConfig.RuntimeParams["statement_timeout"] = cfg.StatementTimeout
		p.ConnConfig.RuntimeParams["lock_timeout"] = cfg.StatementTimeout
	}
	p.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "15s"
	if cfg.DBMaxConns > 0 {
		p.MaxConns = cfg.DBMaxConns
	}
	p.MinConns = 2
	p.MaxConnIdleTime = 5 * time.Minute
	p.HealthCheckPeriod = 30 * time.Second
}

// migrate applies migrations/*.sql in name order, once each. A session advisory lock makes API instances
// that start together take turns, so a migration never runs twice. Migrations have no statement timeout.
func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	db, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer db.Release()
	if _, err := db.Exec(ctx, `SELECT pg_advisory_lock(7352001)`); err != nil {
		return err
	}
	defer db.Exec(context.Background(), `SELECT pg_advisory_unlock(7352001)`)
	if _, err := db.Exec(ctx, `SET statement_timeout = 0`); err != nil {
		return err
	}
	defer db.Exec(context.Background(), `RESET statement_timeout`)
	if _, err := db.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	names, err := fs.Glob(migrationFiles, "migrations/*.sql")
	if err != nil {
		return err
	}
	sort.Strings(names)
	for _, name := range names {
		var done bool
		if err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name = $1)`, name).Scan(&done); err != nil {
			return err
		}
		if done {
			continue
		}
		sql, _ := migrationFiles.ReadFile(name)
		tx, err := db.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("%s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name) VALUES ($1)`, name); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		log.Printf("applied %s", name)
	}
	return nil
}

// bootstrapSuperAdmin creates the one super admin from KEA_SUPERADMIN_EMAIL / _PASSWORD when none exists.
func (a *App) bootstrapSuperAdmin(ctx context.Context) error {
	var exists bool
	if err := a.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM admins WHERE role = 'super_admin')`).Scan(&exists); err != nil || exists {
		return err
	}
	email := strings.ToLower(env("KEA_SUPERADMIN_EMAIL", ""))
	password := env("KEA_SUPERADMIN_PASSWORD", "")
	if email == "" || password == "" {
		log.Printf("no super admin yet: set KEA_SUPERADMIN_EMAIL and KEA_SUPERADMIN_PASSWORD and restart to create one")
		return nil
	}
	if len(password) < 12 {
		return errors.New("KEA_SUPERADMIN_PASSWORD must be at least 12 characters")
	}
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	name := env("KEA_SUPERADMIN_NAME", "Super Admin")
	_, err = a.db.Exec(ctx, `INSERT INTO admins (name, username, email, role, status, password_hash) VALUES ($1, $2, $3, 'super_admin', 'active', $4)`,
		name, strings.Split(email, "@")[0], email, hash)
	if err == nil {
		log.Printf("created super admin %s", email)
	}
	return err
}

func (a *App) cleanupLoop(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			_, _ = a.db.Exec(ctx, `DELETE FROM sessions WHERE expires_at < now()`)
			_, _ = a.db.Exec(ctx, `DELETE FROM oauth_states WHERE expires_at < now()`)
			_, _ = a.db.Exec(ctx, `DELETE FROM password_tokens WHERE expires_at < now() - interval '7 days'`)
			a.limiter.sweep()
		}
	}
}
