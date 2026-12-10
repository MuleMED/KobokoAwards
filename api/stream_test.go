package main

// Phase 5-6 tests: what may be cached by a CDN, and live results for many viewers at once.

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestCacheHeaders(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	c, _ := newVoter(t, app, srv, "sub-cache")
	admin := newClient(t, srv)
	admin.login(t)
	get := func(cl *client, path string) (int, string) {
		res := cl.do("GET", path, nil, "", nil)
		return res.StatusCode, res.Header.Get("Cache-Control")
	}
	for _, tc := range []struct {
		who    *client
		path   string
		status int
		want   string
	}{
		{c, "/public/voting/status", 200, "s-maxage=5"},
		{c, "/editions/" + f.edition + "/public/tallies", 200, "s-maxage=5"},
		{c, "/public/editions", 200, "s-maxage=60"},
		{c, "/public/voting/nominees?category_id=" + f.catA, 200, "s-maxage=60"},
		{c, "/public/editions/00000000-0000-0000-0000-000000000000/winners", 404, "no-store"}, // errors are never stored
		{c, "/voter/voting/eligibility?category_id=" + f.catA, 200, "no-store"},               // personal
		{c, "/auth/voter/me", 200, "no-store"},
		{admin, "/admin/editions/" + f.edition + "/results", 200, "no-store"},
	} {
		status, cc := get(tc.who, tc.path)
		if status != tc.status || !strings.Contains(cc, tc.want) {
			t.Errorf("%s: %d %q, want %d %q", tc.path, status, cc, tc.status, tc.want)
		}
		if strings.Contains(cc, "public") && strings.Contains(tc.want, "no-store") {
			t.Errorf("%s: a personal or error answer is cacheable: %q", tc.path, cc)
		}
	}
}

// sseViewer reads one live results stream and reports each frame's id and data.
type sseViewer struct {
	frames chan [2]string // id, data
	cancel context.CancelFunc
	status int
}

func watch(t *testing.T, url, lastEventID string) *sseViewer {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	if lastEventID != "" {
		req.Header.Set("Last-Event-ID", lastEventID)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	t.Cleanup(cancel) // a failed test never leaves a stream holding the server open
	v := &sseViewer{frames: make(chan [2]string, 100), cancel: cancel, status: res.StatusCode}
	go func() {
		defer res.Body.Close()
		defer close(v.frames)
		sc := bufio.NewScanner(res.Body)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		var id, data string
		for sc.Scan() {
			line := sc.Text()
			switch {
			case strings.HasPrefix(line, "id: "):
				id = line[4:]
			case strings.HasPrefix(line, "data: "):
				data = line[6:]
			case line == "" && data != "":
				v.frames <- [2]string{id, data}
				id, data = "", ""
			}
		}
	}()
	return v
}

func (v *sseViewer) next(t *testing.T, within time.Duration) ([2]string, bool) {
	t.Helper()
	select {
	case f, ok := <-v.frames:
		return f, ok
	case <-time.After(within):
		return [2]string{}, false
	}
}

func votesFor(t *testing.T, data, nominee string) int {
	t.Helper()
	var tally struct {
		Items []struct {
			NomineeID string `json:"nominee_id"`
			Votes     int    `json:"votes"`
		} `json:"items"`
	}
	if err := json.Unmarshal([]byte(data), &tally); err != nil {
		t.Fatal(err)
	}
	for _, it := range tally.Items {
		if it.NomineeID == nominee {
			return it.Votes
		}
	}
	return -1
}

func TestLiveResultsFanOut(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	app.tallies = newTallyHub(app, 100*time.Millisecond, 10_000)
	url := srv.URL + "/api/v1/editions/" + f.edition + "/public/tallies/stream"

	viewers := make([]*sseViewer, 200)
	var wg sync.WaitGroup
	for i := range viewers {
		wg.Add(1)
		go func(i int) { defer wg.Done(); viewers[i] = watch(t, url, "") }(i)
	}
	wg.Wait()
	firstID := ""
	for i, v := range viewers {
		fr, ok := v.next(t, 3*time.Second)
		if !ok || votesFor(t, fr[1], f.nomA1) != 0 {
			t.Fatalf("viewer %d got no first frame", i)
		}
		if firstID == "" {
			firstID = fr[0]
		} else if fr[0] != firstID {
			t.Fatal("viewers got different frames for the same results")
		}
	}

	// 200 viewers, and the database is read about once per interval, not once per viewer.
	before := app.tallies.queries.Load()
	time.Sleep(time.Second)
	if q := app.tallies.queries.Load() - before; q > 15 {
		t.Fatalf("%d result queries in 1 s for 200 viewers; want about 10", q)
	}

	// Half the viewers vanish mid-stream; voting is unaffected and the rest see the new vote.
	for _, v := range viewers[:100] {
		v.cancel()
	}
	c, _ := newVoter(t, app, srv, "sub-live")
	if r := c.vote(f.catA, f.nomA1, "live-key-0001"); r.status != 201 {
		t.Fatalf("vote: %d", r.status)
	}
	for i, v := range viewers[100:] {
		fr, ok := v.next(t, 3*time.Second)
		if !ok || votesFor(t, fr[1], f.nomA1) != 1 || fr[0] == firstID {
			t.Fatalf("viewer %d did not see the vote: %v %s", i, ok, fr[1])
		}
	}

	// Reconnecting with the id it already has: no repeat of the same frame.
	var current string
	app.tallies.mu.Lock()
	current = app.tallies.rooms[f.edition].last.id
	app.tallies.mu.Unlock()
	again := watch(t, url, current)
	if fr, ok := again.next(t, 500*time.Millisecond); ok {
		t.Fatalf("resent a frame the browser already had: %s", fr[0])
	}
	again.cancel()

	// Everyone leaves: the broadcaster stops reading the database.
	for _, v := range viewers[100:] {
		v.cancel()
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		app.tallies.mu.Lock()
		rooms := len(app.tallies.rooms)
		app.tallies.mu.Unlock()
		if rooms == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d broadcasters still running with no viewers", rooms)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if n := app.tallies.conns.Load(); n != 0 {
		t.Fatalf("%d connections still counted", n)
	}
}

func TestLiveResultsSlowViewerCapAndShutdown(t *testing.T) {
	app, srv := newTestApp(t)
	f := seedVoting(t, app)
	hub := newTallyHub(app, 50*time.Millisecond, 2)
	app.tallies = hub

	// A viewer that never reads holds at most one frame: the newest.
	slow, _ := hub.join(f.edition)
	voter, _ := newVoter(t, app, srv, "sub-slow")
	for i, v := range [][2]string{{f.catA, f.nomA1}, {f.catB, f.nomB1}} {
		if r := voter.vote(v[0], v[1], fmt.Sprintf("slow-key-%04d", i)); r.status != 201 {
			t.Fatal(r.status)
		}
		time.Sleep(150 * time.Millisecond)
	}
	if n := len(slow.frames); n != 1 {
		t.Fatalf("slow viewer holds %d frames", n)
	}
	fr := <-slow.frames
	if votesFor(t, string(fr.data), f.nomB1) != 1 {
		t.Fatal("the slow viewer's frame is not the newest")
	}
	hub.leave(f.edition, slow)

	// The connection cap: the third viewer is told to come back later; the page polls instead.
	url := srv.URL + "/api/v1/editions/" + f.edition + "/public/tallies/stream"
	a, b := watch(t, url, ""), watch(t, url, "")
	third := watch(t, url, "")
	if a.status != 200 || b.status != 200 || third.status != 503 {
		t.Fatalf("statuses %d %d %d, want 200 200 503", a.status, b.status, third.status)
	}
	if r := watch(t, srv.URL+"/api/v1/editions/00000000-0000-0000-0000-000000000000/public/tallies/stream", ""); r.status != 404 {
		t.Fatalf("unknown page: %d", r.status)
	}

	// Shutdown ends open streams promptly instead of holding the server open.
	hub.shutdown()
	for _, v := range []*sseViewer{a, b} {
		done := time.After(2 * time.Second)
		for closed := false; !closed; {
			select {
			case _, ok := <-v.frames:
				closed = !ok
			case <-done:
				t.Fatal("a stream stayed open after shutdown")
			}
		}
	}
}
