package main

// Phase 4 tests: counters always agree with the votes, the voter list pages correctly, and an overloaded
// database answers 503 quickly instead of hanging.

import (
	"context"
	"encoding/csv"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// countersMatchVotes compares every counter table with a fresh count of the votes table.
func countersMatchVotes(t *testing.T, app *App) {
	t.Helper()
	ctx := context.Background()
	for name, sql := range map[string]string{
		"vote_counts": `SELECT count(*) FROM (
			SELECT n.id, coalesce((SELECT sum(votes) FROM vote_counts WHERE nominee_id = n.id), 0) AS kept,
				(SELECT count(*) FROM votes WHERE nominee_id = n.id AND invalidated_at IS NULL) AS real
			FROM nominees n) x WHERE kept <> real`,
		"vote_hourly": `SELECT count(*) FROM (
			SELECT c.edition_id, date_trunc('hour', v.cast_at) AS hour, count(*) AS real FROM votes v JOIN categories c ON c.id = v.category_id
			WHERE v.invalidated_at IS NULL GROUP BY 1, 2) r
			FULL JOIN (SELECT edition_id, hour, sum(votes) AS kept FROM vote_hourly GROUP BY 1, 2 HAVING sum(votes) <> 0) k USING (edition_id, hour)
			WHERE coalesce(r.real, 0) <> coalesce(k.kept, 0)`,
		"edition_voters": `SELECT count(*) FROM (
			SELECT c.edition_id, v.voter_id, count(*) FILTER (WHERE v.invalidated_at IS NULL) AS real FROM votes v JOIN categories c ON c.id = v.category_id GROUP BY 1, 2) r
			FULL JOIN edition_voters k USING (edition_id, voter_id)
			WHERE coalesce(r.real, 0) <> coalesce(k.votes, 0)`,
	} {
		var bad int
		if err := app.db.QueryRow(ctx, sql).Scan(&bad); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if bad != 0 {
			t.Errorf("%s disagrees with the votes in %d rows", name, bad)
		}
	}
}

func TestVoteCountersReconcile(t *testing.T) {
	app, srv := newTestApp(t)
	ctx := context.Background()
	f := seedVoting(t, app)
	saved := votesPerVoterPerMinute
	votesPerVoterPerMinute = 10_000
	t.Cleanup(func() { votesPerVoterPerMinute = saved })

	// 60 voters at once, two categories each, plus each one racing a duplicate.
	var wg sync.WaitGroup
	voterIDs := make([]string, 60)
	for i := range voterIDs {
		c, id := newVoter(t, app, srv, fmt.Sprintf("sub-count-%d", i))
		voterIDs[i] = id
		for _, v := range [][2]string{{f.catA, []string{f.nomA1, f.nomA2}[i%2]}, {f.catB, f.nomB1}, {f.catA, f.nomA1}} {
			wg.Add(1)
			go func(c *client, v [2]string, key string) {
				defer wg.Done()
				c.vote(v[0], v[1], key)
			}(c, v, fmt.Sprintf("count-%d-%s-%s", i, v[0][:8], v[1][:8]))
		}
	}
	wg.Wait()
	countersMatchVotes(t, app)
	if n := countVotes(t, app, `true`); n != 120 {
		t.Fatalf("%d votes, want 120", n)
	}

	// Invalidation, a withdrawn nominee and deleting the page all keep the counters right.
	admin := newClient(t, srv)
	admin.login(t)
	for _, id := range voterIDs[:7] {
		if code := admin.json("POST", "/admin/voters/"+id+"/invalidate-votes", map[string]string{"reason": "Test invalidation", "password": testAdminPassword}, nil); code != 200 {
			t.Fatalf("invalidate: %d", code)
		}
	}
	countersMatchVotes(t, app)

	// The admin numbers come from the counters and agree with the rows.
	var stats struct {
		TotalVotes int `json:"total_votes"`
		Voters     int `json:"voters"`
		ByHour     []struct {
			Votes int `json:"votes"`
		} `json:"votes_by_hour"`
	}
	admin.json("GET", "/admin/editions/"+f.edition+"/stats", nil, &stats)
	hourly := 0
	for _, h := range stats.ByHour {
		hourly += h.Votes
	}
	if stats.TotalVotes != 106 || stats.Voters != 53 || hourly != 106 {
		t.Fatalf("stats = %+v (hourly sum %d); want 106 votes from 53 voters", stats, hourly)
	}

	// A rebuild from the votes table gives the same results (the counters can always be repaired).
	before, _ := app.one(ctx, tallySQL, f.edition)
	if _, err := app.db.Exec(ctx, `SELECT vote_counters_rebuild()`); err != nil {
		t.Fatal(err)
	}
	after, _ := app.one(ctx, tallySQL, f.edition)
	strip := func(b []byte) string { return string(b[strings.Index(string(b), `"items"`):]) }
	if strip(before) != strip(after) {
		t.Fatalf("results changed after a rebuild:\n%s\n%s", before, after)
	}
	countersMatchVotes(t, app)

	if code := admin.json("DELETE", "/admin/editions/"+f.edition, map[string]string{"password": testAdminPassword}, nil); code != 204 {
		t.Fatalf("delete page: %d", code)
	}
	var left int
	_ = app.db.QueryRow(ctx, `SELECT (SELECT count(*) FROM vote_counts) + (SELECT count(*) FROM vote_hourly) + (SELECT count(*) FROM edition_voters)`).Scan(&left)
	if left != 0 {
		t.Fatalf("%d counter rows left after deleting the page", left)
	}
}

func TestVoterListPagesFiltersAndExports(t *testing.T) {
	app, srv := newTestApp(t)
	ctx := context.Background()
	f := seedVoting(t, app)
	// 250 voters, one vote each, a second apart; every tenth is flagged; one email starts with "=".
	if _, err := app.db.Exec(ctx, `INSERT INTO voters (google_sub, email, email_verified, flagged)
		SELECT 'sub-list-' || g, CASE WHEN g = 7 THEN '=cmd@example.com' ELSE 'voter' || lpad(g::text, 3, '0') || '@example.com' END, true, g % 10 = 0
		FROM generate_series(1, 250) g`); err != nil {
		t.Fatal(err)
	}
	if _, err := app.db.Exec(ctx, `INSERT INTO votes (voter_id, category_id, nominee_id, cast_at)
		SELECT id, $1, $2, now() - (substr(google_sub, 10)::int * interval '1 second') FROM voters WHERE google_sub LIKE 'sub-list-%'`, f.catA, f.nomA1); err != nil {
		t.Fatal(err)
	}
	admin := newClient(t, srv)
	admin.login(t)
	type page struct {
		Items      []voterRow     `json:"items"`
		NextCursor *string        `json:"next_cursor"`
		Counts     map[string]int `json:"counts"`
	}
	base := "/admin/editions/" + f.edition + "/voters"
	var all []voterRow
	cursor := ""
	for pages := 0; ; pages++ {
		var p page
		path := base + "?limit=100"
		if cursor != "" {
			path += "&cursor=" + url.QueryEscape(cursor)
		}
		if code := admin.json("GET", path, nil, &p); code != 200 {
			t.Fatalf("page %d: %d", pages, code)
		}
		if pages == 0 && (p.Counts["all"] != 250 || p.Counts["flagged"] != 25) {
			t.Fatalf("counts = %v", p.Counts)
		}
		all = append(all, p.Items...)
		if p.NextCursor == nil {
			if pages != 2 {
				t.Fatalf("%d pages, want 3", pages+1)
			}
			break
		}
		cursor = *p.NextCursor
	}
	seen := map[string]bool{}
	for i, v := range all {
		if seen[v.ID] {
			t.Fatalf("voter %s listed twice", v.Email)
		}
		seen[v.ID] = true
		if i > 0 && v.LastVote.After(all[i-1].LastVote) {
			t.Fatal("not newest first")
		}
	}
	if len(all) != 250 {
		t.Fatalf("%d voters listed", len(all))
	}

	var flagged, search, literal page
	admin.json("GET", base+"?filter=flagged", nil, &flagged)
	admin.json("GET", base+"?q=VOTER12", nil, &search)
	admin.json("GET", base+"?q="+url.QueryEscape("voter_"), nil, &literal)
	if len(flagged.Items) != 25 || len(search.Items) != 10 || len(literal.Items) != 0 {
		t.Fatalf("flagged %d, search %d (want 10: voter120 to voter129), literal %d (want 0)", len(flagged.Items), len(search.Items), len(literal.Items))
	}
	if code := admin.json("GET", base+"?cursor=bogus", nil, nil); code != 400 {
		t.Fatalf("bad cursor: %d", code)
	}

	res := admin.do("GET", base+"/export", nil, "", nil)
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/csv") {
		t.Fatalf("export: %d %s", res.StatusCode, res.Header.Get("Content-Type"))
	}
	req, _ := http.NewRequest("GET", admin.base+base+"/export", nil)
	out, err := admin.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(out.Body).ReadAll()
	out.Body.Close()
	if err != nil || len(rows) != 251 {
		t.Fatalf("export has %d rows (%v)", len(rows), err)
	}
	for _, row := range rows {
		if strings.HasPrefix(row[0], "=") {
			t.Fatalf("a spreadsheet formula was exported unescaped: %q", row[0])
		}
	}
	var audited int
	_ = app.db.QueryRow(ctx, `SELECT count(*) FROM audit_log WHERE action = 'voters.export'`).Scan(&audited)
	if audited != 2 {
		t.Fatalf("%d export audit entries, want 2", audited)
	}
}

// busyApp is an API on a one-connection pool with short timeouts, to see how it behaves when overloaded.
func busyApp(t *testing.T) (*App, *httptest.Server, votingFixture) {
	t.Helper()
	base, _ := newTestApp(t)
	f := seedVoting(t, base)
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://localhost:5432/kea_test?sslmode=disable"
	}
	cfg := Config{SiteURL: "http://localhost:3100", APIPublicURL: "http://localhost:3100/api/v1", UploadDir: t.TempDir(),
		DBMaxConns: 1, StatementTimeout: "300ms", RequestTimeout: 500 * time.Millisecond}
	pc, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		t.Fatal(err)
	}
	configurePool(pc, cfg)
	pc.MinConns = 0
	db, err := pgxpool.NewWithConfig(context.Background(), pc)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	app := &App{cfg: cfg, db: db, limiter: newRateLimiter(), images: newImagePipeline()}
	srv := httptest.NewServer(app.routes())
	t.Cleanup(srv.Close)
	return app, srv, f
}

func TestOverloadAnswers503Quickly(t *testing.T) {
	app, srv, f := busyApp(t)
	ctx := context.Background()

	// Every connection is taken: the request gives up at its deadline with 503, not a hang or a 500.
	held, err := app.db.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	res, err := http.Get(srv.URL + "/api/v1/public/voting/status")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 503 || res.Header.Get("Retry-After") == "" || time.Since(start) > 2*time.Second {
		t.Fatalf("pool exhausted: %d after %v", res.StatusCode, time.Since(start))
	}
	held.Release()

	// A vote that cannot get its lock in time is not recorded, and says so.
	c, voter := newVoter(t, app, srv, "sub-locked")
	other, err := pgxpool.New(ctx, app.db.Config().ConnString())
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	tx, err := other.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`, voter, f.catA); err != nil {
		t.Fatal(err)
	}
	r := c.vote(f.catA, f.nomA1, "locked-out-key")
	_ = tx.Rollback(ctx)
	if r.status != 503 || errCode(r.body) != "vote_not_recorded" {
		t.Fatalf("vote while locked: %d %v", r.status, r.body)
	}
	if n := countVotes(t, app, `voter_id = $1`, voter); n != 0 {
		t.Fatal("a vote reported as not recorded was recorded")
	}
	// Once the lock is free, the same key goes through.
	if r := c.vote(f.catA, f.nomA1, "locked-out-key"); r.status != 201 {
		t.Fatalf("retry: %d %v", r.status, r.body)
	}
}

func TestMigrationsTakeTurns(t *testing.T) {
	app, _ := newTestApp(t)
	var wg sync.WaitGroup
	errs := make(chan error, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); errs <- migrate(context.Background(), app.db) }()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
}
