package main

// Endpoint timings against a large synthetic database. Skipped unless PERF_DATABASE_URL is set.
//   createdb kea_perf
//   psql -q -d kea_perf -c 'select 1'   # migrations run when the test starts
//   PERF_DATABASE_URL=postgres://localhost:5432/kea_perf?sslmode=disable go test -run TestPerfEndpoints -v
// The database is seeded by scripts/perf/seed.sql (run it once after the first, migrating, run).
// Never point PERF_DATABASE_URL at real data: the test adds an admin and a session.

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPerfEndpoints(t *testing.T) {
	url := os.Getenv("PERF_DATABASE_URL")
	if url == "" {
		t.Skip("PERF_DATABASE_URL not set")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	var votes int
	_ = db.QueryRow(ctx, `SELECT count(*) FROM votes`).Scan(&votes)
	if votes == 0 {
		t.Skip("no votes: run scripts/perf/seed.sql first")
	}
	dir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(dir, processingDir), 0o755)
	app := &App{cfg: Config{SiteURL: "http://localhost:3100", APIPublicURL: "http://localhost:3100/api/v1", UploadDir: dir}, db: db, limiter: newRateLimiter(), images: newImagePipeline()}
	t.Setenv("KEA_SUPERADMIN_EMAIL", testAdminEmail)
	t.Setenv("KEA_SUPERADMIN_PASSWORD", testAdminPassword)
	if err := app.bootstrapSuperAdmin(ctx); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(app.routes())
	defer srv.Close()
	admin := newClient(t, srv)
	admin.login(t)
	var edition, voter, category string
	_ = db.QueryRow(ctx, `SELECT c.edition_id, v.voter_id, v.category_id FROM votes v JOIN categories c ON c.id = v.category_id LIMIT 1`).Scan(&edition, &voter, &category)
	voterClient := voterSession(t, app, srv, voter)

	t.Logf("database: %d votes", votes)
	for _, ep := range []struct {
		name string
		c    *client
		path string
	}{
		{"eligibility (24-hour check)", voterClient, "/voter/voting/eligibility?category_id=" + category},
		{"public live results", voterClient, "/editions/" + edition + "/public/tallies"},
		{"public winners", voterClient, "/public/editions/" + edition + "/winners"},
		{"admin results", admin, "/admin/editions/" + edition + "/results"},
		{"admin dashboard stats", admin, "/admin/editions/" + edition + "/stats"},
		{"admin voters, first page", admin, "/admin/editions/" + edition + "/voters?limit=100"},
	} {
		var times []time.Duration
		for i := 0; i < 5; i++ {
			start := time.Now()
			res := ep.c.do("GET", ep.path, nil, "", nil)
			times = append(times, time.Since(start))
			if res.StatusCode != http.StatusOK {
				t.Fatalf("%s: status %d", ep.name, res.StatusCode)
			}
		}
		sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
		t.Logf("%-30s median %8.1f ms   max %8.1f ms", ep.name, ms(times[2]), ms(times[4]))
	}

	// Casting a vote end to end (one at a time, so this is latency, not throughput).
	var cat, nom string
	_ = db.QueryRow(ctx, `SELECT c.id, n.id FROM categories c JOIN nominees n ON n.category_id = c.id WHERE c.edition_id = $1 LIMIT 1`, edition).Scan(&cat, &nom)
	var times []time.Duration
	stamp := time.Now().UnixNano()
	for i := 0; i < 200; i++ {
		c, _ := newVoter(t, app, srv, fmt.Sprintf("perf-latency-%d-%d", stamp, i))
		start := time.Now()
		if r := c.vote(cat, nom, fmt.Sprintf("perf-key-%d", i)); r.status != 201 {
			t.Fatalf("vote: %d %v", r.status, r.body)
		}
		times = append(times, time.Since(start))
	}
	sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
	t.Logf("%-30s median %8.1f ms   p95 %8.1f ms   max %8.1f ms", "cast a vote", ms(times[100]), ms(times[190]), ms(times[199]))

	// Live results: 2,000 open streams on one instance. Database reads per second, and how long a
	// vote takes to reach every viewer (the broadcaster reads every 2 s, so up to ~2 s is by design).
	app.tallies = newTallyHub(app, 2*time.Second, 10_000)
	streamURL := srv.URL + "/api/v1/editions/" + edition + "/public/tallies/stream"
	streams := make([]*sseViewer, 2000)
	for i := range streams {
		streams[i] = watch(t, streamURL, "")
	}
	for _, v := range streams {
		if _, ok := v.next(t, 10*time.Second); !ok {
			t.Fatal("a viewer got no first frame")
		}
	}
	q0 := app.tallies.queries.Load()
	time.Sleep(10 * time.Second)
	t.Logf("%-30s %d result reads in 10 s for 2000 viewers", "live results", app.tallies.queries.Load()-q0)
	c, _ := newVoter(t, app, srv, fmt.Sprintf("perf-live-%d", stamp))
	start := time.Now()
	if r := c.vote(cat, nom, "perf-live-key"); r.status != 201 {
		t.Fatalf("vote: %d", r.status)
	}
	var reach []time.Duration
	for _, v := range streams {
		if _, ok := v.next(t, 10*time.Second); !ok {
			t.Fatal("a viewer never saw the vote")
		}
		reach = append(reach, time.Since(start))
	}
	sort.Slice(reach, func(i, j int) bool { return reach[i] < reach[j] })
	t.Logf("%-30s first %6.0f ms   last of 2000 %6.0f ms", "vote reaches viewers", ms(reach[0]), ms(reach[len(reach)-1]))
	for _, v := range streams {
		v.cancel()
	}
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }
