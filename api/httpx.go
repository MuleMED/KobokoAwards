package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

const (
	csrfCookie  = "kea_csrf"
	adminCookie = "kea_admin"
	voterCookie = "kea_voter"
	adminTTL    = 12 * time.Hour
	voterTTL    = 30 * 24 * time.Hour
)

// ---------- responses ----------

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	// Only a successful answer to a public GET keeps the cache policy set by publicCachePolicy;
	// errors and everything else are never stored by a browser or CDN.
	if status >= 300 || w.Header().Get("Cache-Control") == "" {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	if status == http.StatusNoContent {
		return
	}
	switch b := body.(type) {
	case json.RawMessage:
		_, _ = w.Write(b)
	case []byte:
		_, _ = w.Write(b)
	default:
		_ = json.NewEncoder(w).Encode(b)
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

// fail answers 404 for missing rows and logs anything else as a 500.
func fail(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "22P02" { // malformed uuid in the path
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	// Overloaded rather than broken: the request deadline passed while waiting for a connection, or
	// PostgreSQL stopped a statement or lock wait at its timeout. Ask the client to retry shortly.
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &pg) && (pg.Code == "57014" || pg.Code == "55P03")) {
		log.Printf("%s %s: busy: %v", r.Method, r.URL.Path, err)
		w.Header().Set("Retry-After", "5")
		writeError(w, 503, "busy", "The service is busy. Please try again in a few seconds.")
		return
	}
	log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	writeError(w, 500, "server_error", "Something went wrong. Please try again.")
}

func isUnique(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

// readJSON decodes a JSON body (max 1 MB) into a generic map and the target, if given.
func readJSON(r *http.Request) (map[string]any, error) {
	body := map[string]any{}
	if r.Body == nil {
		return body, nil
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	if err := dec.Decode(&body); err != nil && err.Error() != "EOF" {
		return nil, err
	}
	return body, nil
}

// ---------- SQL to JSON ----------

// one runs a query that returns a single JSON value (row_to_json / json_build_object ...).
func (a *App) one(ctx context.Context, sql string, args ...any) (json.RawMessage, error) {
	var out []byte
	err := a.db.QueryRow(ctx, sql, args...).Scan(&out)
	return out, err
}

// page wraps a SELECT (with its own ORDER BY) as {items,total,limit,offset}, honouring ?limit=&offset=.
func (a *App) page(w http.ResponseWriter, r *http.Request, base string, args ...any) {
	limit, offset := 100, 0
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 && v <= 500 {
		limit = v
	}
	if v, err := strconv.Atoi(r.URL.Query().Get("offset")); err == nil && v >= 0 {
		offset = v
	}
	n := len(args)
	sql := fmt.Sprintf(`SELECT json_build_object(
		'items', coalesce((SELECT json_agg(p) FROM (SELECT * FROM (%[1]s) b LIMIT $%[2]d OFFSET $%[3]d) p), '[]'::json),
		'total', (SELECT count(*) FROM (%[1]s) c),
		'limit', $%[2]d::int, 'offset', $%[3]d::int)`, base, n+1, n+2)
	out, err := a.one(r.Context(), sql, append(args, limit, offset)...)
	if err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, 200, json.RawMessage(out))
}

// ---------- tokens, passwords, cookies ----------

func randomToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func tokenHash(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

var (
	dummyOnce sync.Once
	dummyHash []byte
)

func hashPassword(p string) (string, error) {
	h, err := bcrypt.GenerateFromPassword([]byte(p), 12)
	return string(h), err
}

func checkPassword(hash *string, p string) bool {
	if hash == nil || *hash == "" {
		// Spend the same time as a real check so missing accounts are not detectable.
		dummyOnce.Do(func() { dummyHash, _ = bcrypt.GenerateFromPassword([]byte(randomToken()), 12) })
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(p))
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(*hash), []byte(p)) == nil
}

func (a *App) setCookie(w http.ResponseWriter, name, value string, ttl time.Duration, httpOnly bool) {
	c := &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: httpOnly, Secure: a.cfg.CookieSecure, SameSite: http.SameSiteLaxMode}
	if ttl < 0 {
		c.MaxAge = -1
	} else if ttl > 0 {
		c.Expires = time.Now().Add(ttl)
		c.MaxAge = int(ttl.Seconds())
	}
	http.SetCookie(w, c)
}

func (a *App) startSession(ctx context.Context, w http.ResponseWriter, kind, subject string) error {
	token := randomToken()
	ttl := adminTTL
	name := adminCookie
	if kind == "voter" {
		ttl, name = voterTTL, voterCookie
	}
	if _, err := a.db.Exec(ctx, `INSERT INTO sessions (token_hash, kind, subject_id, expires_at) VALUES ($1, $2, $3, $4)`,
		tokenHash(token), kind, subject, time.Now().Add(ttl)); err != nil {
		return err
	}
	a.setCookie(w, name, token, ttl, true)
	return nil
}

func (a *App) endSession(ctx context.Context, w http.ResponseWriter, r *http.Request, kind string) {
	name := adminCookie
	if kind == "voter" {
		name = voterCookie
	}
	if c, err := r.Cookie(name); err == nil {
		_, _ = a.db.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash(c.Value))
	}
	a.setCookie(w, name, "", -1, true)
}

// sessionSubject returns the signed-in admin or voter id for this request, or "".
func (a *App) sessionSubject(r *http.Request, kind string) string {
	name := adminCookie
	if kind == "voter" {
		name = voterCookie
	}
	c, err := r.Cookie(name)
	if err != nil || c.Value == "" {
		return ""
	}
	var id string
	if err := a.db.QueryRow(r.Context(), `SELECT subject_id FROM sessions WHERE token_hash = $1 AND kind = $2 AND expires_at > now()`,
		tokenHash(c.Value), kind).Scan(&id); err != nil {
		return ""
	}
	return id
}

// csrfToken returns the double-submit token, setting the cookie the first time.
func (a *App) csrfToken(w http.ResponseWriter, r *http.Request) {
	token := ""
	if c, err := r.Cookie(csrfCookie); err == nil && len(c.Value) >= 32 {
		token = c.Value
	} else {
		token = randomToken()
		a.setCookie(w, csrfCookie, token, 0, false)
	}
	writeJSON(w, 200, map[string]string{"csrf_token": token})
}

// ---------- middleware ----------

func (a *App) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("X-Frame-Options", "DENY")
		// CORS for when the website calls the API on another origin (not needed behind the site's /api proxy).
		if origin := r.Header.Get("Origin"); origin != "" && origin == a.cfg.SiteURL {
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Credentials", "true")
			h.Set("Vary", "Origin")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Accept, X-CSRF-Token, Idempotency-Key")
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(204)
				return
			}
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			c, err := r.Cookie(csrfCookie)
			header := r.Header.Get("X-CSRF-Token")
			if err != nil || header == "" || subtle.ConstantTimeCompare([]byte(c.Value), []byte(header)) != 1 {
				writeError(w, 403, "csrf", "Your session expired. Refresh the page and try again.")
				return
			}
		}
		if policy := publicCachePolicy(r); policy != "" {
			h.Set("Cache-Control", policy)
		}
		if a.cfg.RequestTimeout > 0 && !longRunning(r) {
			ctx, cancel := context.WithTimeout(r.Context(), a.cfg.RequestTimeout)
			defer cancel()
			r = r.WithContext(ctx)
		}
		next.ServeHTTP(w, r)
	})
}

// publicCachePolicy is the CDN cache rule for a public GET, or "" for none. These answers are the same
// for every visitor (no cookies are read or set under /public), so a CDN may store and share them.
// Times are short where admins expect changes to show quickly; stale-if-error keeps the public site
// readable from the CDN if the API is down. Personal data (/voter, /auth, /admin) is never cached.
func publicCachePolicy(r *http.Request) string {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return ""
	}
	p := r.URL.Path
	switch {
	case strings.HasSuffix(p, "/public/tallies/stream"):
		return ""
	case p == "/api/v1/public/voting/status", strings.HasSuffix(p, "/public/tallies"):
		return "public, max-age=0, s-maxage=5, stale-while-revalidate=10, stale-if-error=300"
	case strings.HasPrefix(p, "/api/v1/public/"):
		return "public, max-age=0, s-maxage=60, stale-while-revalidate=300, stale-if-error=86400"
	}
	return ""
}

// longRunning requests have no request deadline: live streams, exports, uploads, and the Super Admin's
// bulk vote operations (which raise their own statement timeout inside their transaction).
func longRunning(r *http.Request) bool {
	p := r.URL.Path
	return strings.HasSuffix(p, "/stream") || strings.HasSuffix(p, "/export") || p == "/api/v1/admin/uploads" ||
		strings.Contains(p, "/clear/") || strings.HasSuffix(p, "/invalidate-votes") ||
		(r.Method == http.MethodDelete && strings.HasPrefix(p, "/api/v1/admin/editions/"))
}

// bulkTimeout lifts the statement timeout for one transaction that may touch millions of votes.
func bulkTimeout(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `SET LOCAL statement_timeout = '10min'; SET LOCAL lock_timeout = '30s'`)
	return err
}

// ---------- rate limiting (fixed window, in memory, per instance) ----------

// maxLimiterKeys bounds the limiter's memory. When it is full, expired windows are dropped; if it is
// still full, new keys are refused (fail closed) rather than letting a flood of fake keys grow it.
const maxLimiterKeys = 200_000

type rateLimiter struct {
	mu   sync.Mutex
	hits map[string]*window
}
type window struct {
	start time.Time
	per   time.Duration
	count int
}

func newRateLimiter() *rateLimiter { return &rateLimiter{hits: map[string]*window{}} }

func (l *rateLimiter) allow(key string, max int, per time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	w := l.hits[key]
	if w == nil || now.Sub(w.start) > per {
		if w == nil && len(l.hits) >= maxLimiterKeys {
			l.sweepLocked(now)
			if len(l.hits) >= maxLimiterKeys {
				return false
			}
		}
		l.hits[key] = &window{start: now, per: per, count: 1}
		return true
	}
	w.count++
	return w.count <= max
}

func (l *rateLimiter) sweepLocked(now time.Time) {
	for k, w := range l.hits {
		if now.Sub(w.start) > w.per {
			delete(l.hits, k)
		}
	}
}

func (l *rateLimiter) sweep() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweepLocked(time.Now())
}

// clientIP is the address used for per-IP limits.
//
// X-Forwarded-For is never read: the website's /api proxy passes on whatever the browser sent, so it is
// chosen by the client. The only trusted source is CLIENT_IP_HEADER, a header that the proxy in front of
// the site always overwrites (Cloudflare: CF-Connecting-IP). Without it, the address is the connection's,
// which behind the website proxy is the same for every visitor (see AUDIT.md H3).
func (a *App) clientIP(r *http.Request) string {
	if h := a.cfg.ClientIPHeader; h != "" {
		if ip := net.ParseIP(strings.TrimSpace(r.Header.Get(h))); ip != nil {
			return ip.String()
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (a *App) limited(w http.ResponseWriter, r *http.Request, bucket string, max int, per time.Duration) bool {
	return a.limitedKey(w, bucket+"|"+a.clientIP(r), max, per)
}

// limitedKey rate-limits by any key (a voter id, an account), answering 429 when over the limit.
func (a *App) limitedKey(w http.ResponseWriter, key string, max int, per time.Duration) bool {
	if a.limiter.allow(key, max, per) {
		return false
	}
	w.Header().Set("Retry-After", strconv.Itoa(int(per.Seconds())))
	writeError(w, 429, "rate_limited", "Too many requests. Please wait and try again.")
	return true
}

// ---------- small helpers ----------

func str(body map[string]any, key string) string {
	v, _ := body[key].(string)
	return strings.TrimSpace(v)
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// nullable turns "" into SQL NULL.
func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func slugify(s string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(s) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	out := strings.TrimSuffix(b.String(), "-")
	if len(out) > 80 {
		out = strings.TrimSuffix(out[:80], "-")
	}
	return out
}
