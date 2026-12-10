package main

// Voting engine tests: the real handlers and the real PostgreSQL rules (locks, constraints, triggers).

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type votingFixture struct {
	edition, catA, catB, nomA1, nomA2, nomB1 string
}

func seedVoting(t *testing.T, app *App) votingFixture {
	t.Helper()
	ctx := context.Background()
	var f votingFixture
	q := func(sql string, dest *string, args ...any) {
		if err := app.db.QueryRow(ctx, sql, args...).Scan(dest); err != nil {
			t.Fatal(err)
		}
	}
	q(`INSERT INTO editions (name, slug, year, voting_state, voting_opens_at_utc, voting_closes_at_utc)
		VALUES ('Test Awards', 'test-awards', 2026, 'open', now() - interval '1 day', now() + interval '10 days') RETURNING id`, &f.edition)
	q(`INSERT INTO categories (edition_id, name, display_order) VALUES ($1, 'Best Artist', 1) RETURNING id`, &f.catA, f.edition)
	q(`INSERT INTO categories (edition_id, name, display_order) VALUES ($1, 'Best Song', 2) RETURNING id`, &f.catB, f.edition)
	q(`INSERT INTO nominees (category_id, name, display_order) VALUES ($1, 'Artist One', 1) RETURNING id`, &f.nomA1, f.catA)
	q(`INSERT INTO nominees (category_id, name, display_order) VALUES ($1, 'Artist Two', 2) RETURNING id`, &f.nomA2, f.catA)
	q(`INSERT INTO nominees (category_id, name, display_order) VALUES ($1, 'Song One', 1) RETURNING id`, &f.nomB1, f.catB)
	return f
}

// newVoter creates a voter (as Google sign-in would) and returns a browser signed in as them.
func newVoter(t *testing.T, app *App, srv *httptest.Server, sub string) (*client, string) {
	t.Helper()
	var id string
	if err := app.db.QueryRow(context.Background(), `INSERT INTO voters (google_sub, email, email_verified) VALUES ($1, $1 || '@example.com', true)
		ON CONFLICT (google_sub) DO UPDATE SET last_login_at = now() RETURNING id`, sub).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return voterSession(t, app, srv, id), id
}

// voterSession is another browser or device signed in as the same voter.
func voterSession(t *testing.T, app *App, srv *httptest.Server, voterID string) *client {
	t.Helper()
	token := randomToken()
	if _, err := app.db.Exec(context.Background(), `INSERT INTO sessions (token_hash, kind, subject_id, expires_at) VALUES ($1, 'voter', $2, now() + interval '1 day')`,
		tokenHash(token), voterID); err != nil {
		t.Fatal(err)
	}
	c := newClient(t, srv)
	c.http.Jar.SetCookies(mustURL(srv.URL), []*http.Cookie{{Name: voterCookie, Value: token, Path: "/"}})
	return c
}

type voteReply struct {
	status   int
	replayed bool
	body     map[string]any
}

func (c *client) vote(category, nominee, key string) voteReply {
	c.t.Helper()
	b, _ := json.Marshal(map[string]string{"category_id": category, "nominee_id": nominee})
	req, _ := http.NewRequest("POST", c.base+"/voter/voting/votes", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CSRF-Token", c.csrf)
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Error(err)
		return voteReply{}
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	out := voteReply{status: res.StatusCode, replayed: res.Header.Get("Idempotent-Replayed") == "true", body: map[string]any{}}
	_ = json.Unmarshal(data, &out.body)
	return out
}

func errCode(body map[string]any) string {
	e, _ := body["error"].(map[string]any)
	s, _ := e["code"].(string)
	return s
}

func countVotes(t *testing.T, app *App, where string, args ...any) int {
	t.Helper()
	var n int
	if err := app.db.QueryRow(context.Background(), `SELECT count(*) FROM votes WHERE `+where, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// backdate moves a voter's votes into the past. Votes are append-only (a trigger refuses edits), so the
// test switches triggers off for this one transaction, as only a database superuser can.
func backdate(t *testing.T, app *App, voter string, by time.Duration) {
	t.Helper()
	ctx := context.Background()
	tx, err := app.db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
		t.Skipf("cannot backdate votes (needs a superuser test database): %v", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE votes SET cast_at = cast_at - $2::interval WHERE voter_id = $1`, voter, fmt.Sprintf("%d seconds", int(by.Seconds()))); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestVotingRules(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	phone, voter := newVoter(t, app, srv, "sub-voter-1")

	first := phone.vote(f.catA, f.nomA1, "key-0001-first")
	if first.status != 201 {
		t.Fatalf("first vote: %d %v", first.status, first.body)
	}
	cast, _ := time.Parse(time.RFC3339Nano, first.body["cast_at_utc"].(string))
	next, _ := time.Parse(time.RFC3339Nano, first.body["next_eligible_at_utc"].(string))
	if next.Sub(cast) != 24*time.Hour {
		t.Errorf("next eligible %v is not 24h after %v", next, cast)
	}

	// Same category within 24 hours: refused, with the times the page needs for its countdown.
	again := phone.vote(f.catA, f.nomA2, "key-0002-again")
	if again.status != 409 || errCode(again.body) != "cooldown" {
		t.Fatalf("second vote in the category: %d %v", again.status, again.body)
	}
	if again.body["category_id"] != f.catA || again.body["last_vote_at_utc"] == nil || again.body["next_eligible_at_utc"] == nil {
		t.Errorf("cooldown answer is missing fields: %v", again.body)
	}
	if s, _ := again.body["seconds_remaining"].(float64); s < 86000 || s > 86400 {
		t.Errorf("seconds_remaining = %v", again.body["seconds_remaining"])
	}
	var elig eligibilityResult
	phone.json("GET", "/voter/voting/eligibility?category_id="+f.catA, nil, &elig)
	if elig.CanVote || elig.Reason != "cooldown" || elig.SecondsRemaining <= 0 || elig.LastVoteAt == nil {
		t.Errorf("eligibility = %+v", elig)
	}

	// A different category is independent: allowed at once.
	if r := phone.vote(f.catB, f.nomB1, "key-0003-song"); r.status != 201 {
		t.Fatalf("vote in another category: %d %v", r.status, r.body)
	}

	// Another browser or device, or signing out and in again: the same voter, the same rule.
	laptop := voterSession(t, app, srv, voter)
	if r := laptop.vote(f.catA, f.nomA2, "key-0004-laptop"); r.status != 409 || errCode(r.body) != "cooldown" {
		t.Fatalf("other device bypassed the rule: %d %v", r.status, r.body)
	}

	// Just under 24 hours later: still refused. Just over: allowed.
	backdate(t, app, voter, 24*time.Hour-time.Minute)
	if r := laptop.vote(f.catA, f.nomA2, "key-0005-almost"); r.status != 409 {
		t.Fatalf("23h59m later: %d", r.status)
	}
	backdate(t, app, voter, 2*time.Minute)
	if r := laptop.vote(f.catA, f.nomA2, "key-0006-nextday"); r.status != 201 {
		t.Fatalf("24h later: %d %v", r.status, r.body)
	}
	if n := countVotes(t, app, `voter_id = $1`, voter); n != 3 {
		t.Fatalf("%d votes recorded, want 3", n)
	}
}

func TestVotingRefusals(t *testing.T) {
	app, srv := newTestApp(t)
	ctx := context.Background()
	f := seedVoting(t, app)
	c, voter := newVoter(t, app, srv, "sub-refusals")
	setEdition := func(sql string) {
		t.Helper()
		if _, err := app.db.Exec(ctx, `UPDATE editions SET `+sql+` WHERE id = $1`, f.edition); err != nil {
			t.Fatal(err)
		}
	}
	key := 0
	try := func(category, nominee string) voteReply {
		key++
		return c.vote(category, nominee, fmt.Sprintf("refusal-key-%04d", key))
	}

	if r := try(f.catA, "00000000-0000-0000-0000-000000000000"); r.status != 404 {
		t.Errorf("unknown nominee: %d", r.status)
	}
	if r := try(f.catA, f.nomB1); r.status != 404 {
		t.Errorf("nominee from another category: %d", r.status)
	}
	if r := try("not-a-uuid", f.nomA1); r.status != 400 {
		t.Errorf("malformed category: %d", r.status)
	}
	if r := c.vote(f.catA, f.nomA1, ""); r.status != 400 || errCode(r.body) != "idempotency_key" {
		t.Errorf("no idempotency key: %d", r.status)
	}

	cases := []struct{ set, reason string }{
		{"voting_state = 'closed'", "closed"},
		{"voting_state = 'paused'", "paused"},
		{"voting_state = 'scheduled'", "not_open"},
		{"voting_state = 'open', voting_opens_at_utc = now() + interval '1 hour'", "not_open"},                            // before opening
		{"voting_opens_at_utc = now() - interval '2 days', voting_closes_at_utc = now() - interval '1 second'", "closed"}, // after closing
	}
	for _, tc := range cases {
		setEdition(tc.set)
		if r := try(f.catA, f.nomA1); r.status != 409 || errCode(r.body) != tc.reason {
			t.Errorf("%s: %d %v, want %s", tc.set, r.status, r.body, tc.reason)
		}
	}
	setEdition("voting_state = 'open', voting_opens_at_utc = now() - interval '1 day', voting_closes_at_utc = now() + interval '1 day'")

	if _, err := app.db.Exec(ctx, `UPDATE nominees SET withdrawn = true WHERE id = $1`, f.nomA2); err != nil {
		t.Fatal(err)
	}
	if r := try(f.catA, f.nomA2); r.status != 409 || errCode(r.body) != "nominee_withdrawn" {
		t.Errorf("withdrawn nominee: %d %v", r.status, r.body)
	}
	if _, err := app.db.Exec(ctx, `UPDATE voters SET status = 'blocked' WHERE id = $1`, voter); err != nil {
		t.Fatal(err)
	}
	if r := try(f.catA, f.nomA1); r.status != 409 || errCode(r.body) != "voter_inactive" {
		t.Errorf("blocked voter: %d %v", r.status, r.body)
	}
	if n := countVotes(t, app, `true`); n != 0 {
		t.Fatalf("a refused request recorded %d votes", n)
	}

	// Without a session, or without the CSRF header: refused before anything is read.
	anon := newClient(t, srv)
	if r := anon.vote(f.catA, f.nomA1, "anon-key-0001"); r.status != 401 {
		t.Errorf("no session: %d", r.status)
	}
	c2, _ := newVoter(t, app, srv, "sub-csrf")
	c2.csrf = ""
	if r := c2.vote(f.catA, f.nomA1, "csrf-key-0001"); r.status != 403 {
		t.Errorf("no CSRF header: %d", r.status)
	}
}

func TestVoteIdempotency(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	c, voter := newVoter(t, app, srv, "sub-idem")

	first := c.vote(f.catA, f.nomA1, "same-key-123")
	retry := c.vote(f.catA, f.nomA1, "same-key-123") // the network dropped the answer; the browser retries
	if first.status != 201 || retry.status != 201 || !retry.replayed || retry.body["vote_id"] != first.body["vote_id"] {
		t.Fatalf("retry: %v / %v", first, retry)
	}
	if mismatch := c.vote(f.catA, f.nomA2, "same-key-123"); mismatch.status != 422 || errCode(mismatch.body) != "idempotency_mismatch" {
		t.Fatalf("key reused for a different vote: %d %v", mismatch.status, mismatch.body)
	}
	if mismatch := c.vote(f.catB, f.nomB1, "same-key-123"); mismatch.status != 422 {
		t.Fatalf("key reused for another category: %d", mismatch.status)
	}
	// A key belongs to its voter: another voter using the same key casts their own vote.
	other, _ := newVoter(t, app, srv, "sub-idem-2")
	if r := other.vote(f.catA, f.nomA1, "same-key-123"); r.status != 201 || r.replayed {
		t.Fatalf("another voter's key: %v", r)
	}
	if n := countVotes(t, app, `voter_id = $1`, voter); n != 1 {
		t.Fatalf("%d votes, want 1", n)
	}
}

func TestConcurrentVotes(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	saved := votesPerVoterPerMinute
	votesPerVoterPerMinute = 10_000
	t.Cleanup(func() { votesPerVoterPerMinute = saved })

	t.Run("one voter, one category, many devices at once", func(t *testing.T) {
		_, voter := newVoter(t, app, srv, "sub-race")
		devices := make([]*client, 40)
		for i := range devices {
			devices[i] = voterSession(t, app, srv, voter)
		}
		results := make([]voteReply, len(devices))
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i, d := range devices {
			wg.Add(1)
			go func(i int, d *client) {
				defer wg.Done()
				<-start
				results[i] = d.vote(f.catA, f.nomA1, fmt.Sprintf("race-key-%04d", i))
			}(i, d)
		}
		close(start)
		wg.Wait()
		ok, cooldown := 0, 0
		for _, r := range results {
			switch {
			case r.status == 201:
				ok++
			case r.status == 409 && errCode(r.body) == "cooldown":
				cooldown++
			default:
				t.Errorf("unexpected answer: %d %v", r.status, r.body)
			}
		}
		if ok != 1 || cooldown != len(devices)-1 {
			t.Fatalf("%d accepted, %d refused; want 1 and %d", ok, cooldown, len(devices)-1)
		}
		if n := countVotes(t, app, `voter_id = $1`, voter); n != 1 {
			t.Fatalf("%d votes in the database", n)
		}
	})

	t.Run("the same request sent many times at once", func(t *testing.T) {
		c, voter := newVoter(t, app, srv, "sub-double-tap")
		results := make([]voteReply, 30)
		var wg sync.WaitGroup
		for i := range results {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				results[i] = c.vote(f.catA, f.nomA2, "double-tap-key")
			}(i)
		}
		wg.Wait()
		for _, r := range results {
			if r.status != 201 || r.body["vote_id"] != results[0].body["vote_id"] {
				t.Fatalf("answers differ: %v vs %v", r, results[0])
			}
		}
		if n := countVotes(t, app, `voter_id = $1`, voter); n != 1 {
			t.Fatalf("%d votes in the database", n)
		}
	})

	t.Run("many voters, same nominee and different categories at once", func(t *testing.T) {
		voters := make([]*client, 50)
		for i := range voters {
			voters[i], _ = newVoter(t, app, srv, fmt.Sprintf("sub-crowd-%d", i))
		}
		before := countVotes(t, app, `nominee_id = $1`, f.nomA1)
		var wg sync.WaitGroup
		failures := make(chan string, 200)
		for i, c := range voters {
			for _, v := range [][2]string{{f.catA, f.nomA1}, {f.catB, f.nomB1}} {
				wg.Add(1)
				go func(i int, c *client, v [2]string) {
					defer wg.Done()
					if r := c.vote(v[0], v[1], fmt.Sprintf("crowd-%d-%s", i, v[0][:8])); r.status != 201 {
						failures <- fmt.Sprintf("%d %v", r.status, r.body)
					}
				}(i, c, v)
			}
		}
		wg.Wait()
		close(failures)
		for msg := range failures {
			t.Error(msg)
		}
		if n := countVotes(t, app, `nominee_id = $1`, f.nomA1) - before; n != 50 {
			t.Fatalf("Artist One gained %d votes, want 50", n)
		}
		// The live count agrees with the rows.
		var tally struct {
			Items []struct {
				NomineeID string `json:"nominee_id"`
				Votes     int    `json:"votes"`
			} `json:"items"`
		}
		voters[0].json("GET", "/editions/"+f.edition+"/public/tallies", nil, &tally)
		for _, it := range tally.Items {
			if want := countVotes(t, app, `nominee_id = $1 AND invalidated_at IS NULL`, it.NomineeID); it.Votes != want {
				t.Errorf("tally %s = %d, rows = %d", it.NomineeID, it.Votes, want)
			}
		}
	})
}

func TestVoteRateLimitIsPerVoter(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	flooder, _ := newVoter(t, app, srv, "sub-flood")
	limited := 0
	for i := 0; i < votesPerVoterPerMinute+5; i++ {
		if r := flooder.vote(f.catA, f.nomA1, fmt.Sprintf("flood-key-%04d", i)); r.status == 429 {
			limited++
		}
	}
	if limited != 5 {
		t.Fatalf("%d requests limited, want 5", limited)
	}
	// Everyone here shares one IP address (as behind a mobile carrier): other voters are unaffected.
	for i := 0; i < 30; i++ {
		c, _ := newVoter(t, app, srv, fmt.Sprintf("sub-same-ip-%d", i))
		if r := c.vote(f.catA, f.nomA1, "neighbour-key"); r.status != 201 {
			t.Fatalf("voter %d behind the same IP: %d", i, r.status)
		}
	}
}

func TestClientIPAndLimiterBounds(t *testing.T) {
	a := &App{}
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.5:4321"
	r.Header.Set("X-Forwarded-For", "6.6.6.6")
	r.Header.Set("CF-Connecting-IP", "41.210.1.2")
	if ip := a.clientIP(r); ip != "10.0.0.5" {
		t.Errorf("X-Forwarded-For or an unconfigured header was trusted: %s", ip)
	}
	a.cfg.ClientIPHeader = "CF-Connecting-IP"
	if ip := a.clientIP(r); ip != "41.210.1.2" {
		t.Errorf("configured header ignored: %s", ip)
	}
	r.Header.Set("CF-Connecting-IP", "not-an-ip")
	if ip := a.clientIP(r); ip != "10.0.0.5" {
		t.Errorf("garbage header accepted: %s", ip)
	}

	l := newRateLimiter()
	for i := 0; i < maxLimiterKeys; i++ {
		l.allow(fmt.Sprint("k", i), 5, time.Hour)
	}
	if l.allow("one-more", 5, time.Hour) {
		t.Error("the limiter grew past its bound")
	}
	if len(l.hits) > maxLimiterKeys {
		t.Errorf("limiter holds %d keys", len(l.hits))
	}
}

func TestVotesAreKeptAndInvalidationIsAudited(t *testing.T) {
	app, srv := newTestApp(t)
	ctx := context.Background()
	f := seedVoting(t, app)
	v1, voter1 := newVoter(t, app, srv, "sub-keep-1")
	v2, _ := newVoter(t, app, srv, "sub-keep-2")
	v1.vote(f.catA, f.nomA1, "keep-key-0001")
	v2.vote(f.catA, f.nomA2, "keep-key-0002")
	v1.vote(f.catB, f.nomB1, "keep-key-0003")

	admin := newClient(t, srv)
	admin.login(t)
	var errBody map[string]any
	if code := admin.json("DELETE", "/admin/nominees/"+f.nomA2, nil, &errBody); code != 409 || errCode(errBody) != "has_votes" {
		t.Fatalf("delete nominee with votes: %d %v", code, errBody)
	}
	if code := admin.json("DELETE", "/admin/categories/"+f.catA, nil, nil); code != 409 {
		t.Fatalf("delete category with votes: %d", code)
	}
	if code := admin.json("POST", "/admin/editions/"+f.edition+"/clear/nominees", map[string]string{"password": testAdminPassword}, nil); code != 409 {
		t.Fatalf("clear nominees with votes: %d", code)
	}
	if n := countVotes(t, app, `true`); n != 3 {
		t.Fatalf("votes lost: %d", n)
	}

	// The database itself refuses, whatever the code path.
	if _, err := app.db.Exec(ctx, `DELETE FROM nominees WHERE id = $1`, f.nomA2); err == nil {
		t.Fatal("the database let a nominee with votes be deleted")
	}
	if _, err := app.db.Exec(ctx, `UPDATE votes SET nominee_id = $1 WHERE nominee_id = $2`, f.nomA1, f.nomA2); err == nil {
		t.Fatal("a recorded vote was moved to another nominee")
	}

	// Withdrawing a nominee hides them from voting and the public count; their votes stay in the admin results.
	if code := admin.json("PATCH", "/admin/nominees/"+f.nomA2, map[string]any{"withdrawn": true}, nil); code != 200 {
		t.Fatalf("withdraw: %d", code)
	}
	var nominees struct {
		Items []map[string]any `json:"items"`
	}
	v1.json("GET", "/public/voting/nominees?category_id="+f.catA, nil, &nominees)
	if len(nominees.Items) != 1 {
		t.Fatalf("withdrawn nominee still listed: %v", nominees.Items)
	}
	var public, results struct {
		Items []map[string]any `json:"items"`
	}
	v1.json("GET", "/editions/"+f.edition+"/public/tallies", nil, &public)
	admin.json("GET", "/admin/editions/"+f.edition+"/results", nil, &results)
	for _, it := range public.Items {
		if it["nominee_id"] == f.nomA2 {
			t.Fatal("withdrawn nominee in the public tally")
		}
	}
	found := false
	for _, it := range results.Items {
		if it["nominee_id"] == f.nomA2 {
			found = it["withdrawn"] == true && it["votes"] == float64(1)
		}
	}
	if !found {
		t.Fatalf("admin results lost the withdrawn nominee's vote: %v", results.Items)
	}

	// Invalidating one voter's votes: Super Admin, a reason and the password; rows kept, counts drop.
	plain := createPlainAdmin(t, app, srv)
	if code := plain.json("POST", "/admin/voters/"+voter1+"/invalidate-votes", map[string]string{"reason": "Bot pattern", "password": "plain-admin-password"}, nil); code != 403 {
		t.Fatalf("plain admin invalidated votes: %d", code)
	}
	if code := admin.json("POST", "/admin/voters/"+voter1+"/invalidate-votes", map[string]string{"password": testAdminPassword}, nil); code != 400 {
		t.Fatalf("invalidation without a reason: %d", code)
	}
	var inv map[string]any
	if code := admin.json("POST", "/admin/voters/"+voter1+"/invalidate-votes", map[string]string{"reason": "Bot pattern from one device", "password": testAdminPassword, "edition_id": f.edition}, &inv); code != 200 || inv["invalidated"] != float64(2) {
		t.Fatalf("invalidate: %d %v", code, inv)
	}
	if n := countVotes(t, app, `voter_id = $1`, voter1); n != 2 {
		t.Fatal("invalidated votes were deleted")
	}
	if n := countVotes(t, app, `voter_id = $1 AND invalidated_at IS NOT NULL AND invalidation_reason = 'Bot pattern from one device'`, voter1); n != 2 {
		t.Fatal("invalidation not recorded on the votes")
	}
	if _, err := app.db.Exec(ctx, `UPDATE votes SET invalidated_at = NULL, invalidation_reason = NULL WHERE voter_id = $1`, voter1); err == nil {
		t.Fatal("an invalidation was silently undone")
	}
	var detail map[string]any
	var ip *string
	if err := app.db.QueryRow(ctx, `SELECT detail, ip FROM audit_log WHERE action = 'voter.invalidate_votes'`).Scan(&detail, &ip); err != nil {
		t.Fatal(err)
	}
	if detail["reason"] != "Bot pattern from one device" || detail["votes"] != float64(2) || ip == nil {
		t.Fatalf("audit entry = %v %v", detail, ip)
	}

	// "Clear votes" also invalidates (with a reason) rather than deleting.
	if code := admin.json("POST", "/admin/editions/"+f.edition+"/clear/votes", map[string]string{"password": testAdminPassword}, nil); code != 400 {
		t.Fatalf("clear votes without a reason: %d", code)
	}
	if code := admin.json("POST", "/admin/editions/"+f.edition+"/clear/votes", map[string]string{"password": testAdminPassword, "reason": "Rehearsal votes before launch"}, nil); code != 200 {
		t.Fatalf("clear votes: %d", code)
	}
	if n := countVotes(t, app, `true`); n != 3 {
		t.Fatalf("clear votes deleted rows: %d left", n)
	}
	if n := countVotes(t, app, `invalidated_at IS NULL`); n != 0 {
		t.Fatalf("%d votes still counted after clearing", n)
	}
	// An invalidated vote no longer blocks the category.
	if r := v1.vote(f.catA, f.nomA1, "keep-key-0004"); r.status != 201 {
		t.Fatalf("vote after invalidation: %d %v", r.status, r.body)
	}
}

func createPlainAdmin(t *testing.T, app *App, srv *httptest.Server) *client {
	t.Helper()
	hash, _ := hashPassword("plain-admin-password")
	if _, err := app.db.Exec(context.Background(), `INSERT INTO admins (name, username, email, role, status, password_hash)
		VALUES ('Plain Admin', 'plain', 'plain.admin@example.invalid', 'admin', 'active', $1)`, hash); err != nil {
		t.Fatal(err)
	}
	c := newClient(t, srv)
	if code := c.json("POST", "/auth/admin/login", map[string]string{"email": "plain.admin@example.invalid", "password": "plain-admin-password"}, nil); code != 200 {
		t.Fatalf("plain admin login: %d", code)
	}
	return c
}
