package main

// Live results over server-sent events, built to be watched by many people at once.
//
// One broadcaster per vote page per API instance reads the counts (one ~3 ms query) every interval and
// hands the same frame to every connected viewer, so database load does not grow with the audience.
// Each viewer holds at most one pending frame: a slow phone gets the newest results when it catches up,
// never a growing queue. Frames carry an id derived from their content, the same on every instance, so a
// browser that reconnects (to any instance) with Last-Event-ID is not re-sent what it already has.
//
// Votes never depend on this: a vote commits in its own transaction, and a viewer's stream failing or
// being refused (503 at the connection cap) changes nothing but that viewer, whose page falls back to
// polling the cached snapshot endpoint.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
)

type tallyFrame struct {
	id   string
	data []byte
}

type tallyViewer struct {
	frames chan tallyFrame // capacity 1: newest frame wins
}

type tallyRoom struct {
	viewers map[*tallyViewer]struct{}
	last    *tallyFrame
	stop    context.CancelFunc
}

type tallyHub struct {
	app      *App
	interval time.Duration
	maxConns int64
	conns    atomic.Int64
	queries  atomic.Int64 // database reads, for tests and metrics
	mu       sync.Mutex
	rooms    map[string]*tallyRoom
	stopping chan struct{} // closed at shutdown: every stream ends
	once     sync.Once
}

func newTallyHub(app *App, interval time.Duration, maxConns int) *tallyHub {
	return &tallyHub{app: app, interval: interval, maxConns: int64(maxConns), rooms: map[string]*tallyRoom{}, stopping: make(chan struct{})}
}

func (h *tallyHub) shutdown() { h.once.Do(func() { close(h.stopping) }) }

// frameFor builds a frame; its id ignores generated_at_utc so unchanged results keep the same id.
// The data is compacted onto one line: PostgreSQL's json_agg puts line breaks between items, and a line
// break inside an event's data line would cut the event short.
func frameFor(data []byte) tallyFrame {
	var compact bytes.Buffer
	if json.Compact(&compact, data) == nil {
		data = compact.Bytes()
	}
	var m map[string]any
	key := data
	if json.Unmarshal(data, &m) == nil {
		delete(m, "generated_at_utc")
		key, _ = json.Marshal(m)
	}
	sum := sha256.Sum256(key)
	return tallyFrame{id: hex.EncodeToString(sum[:8]), data: data}
}

func (h *tallyHub) join(edition string) (*tallyViewer, *tallyFrame) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room := h.rooms[edition]
	if room == nil {
		ctx, cancel := context.WithCancel(context.Background())
		room = &tallyRoom{viewers: map[*tallyViewer]struct{}{}, stop: cancel}
		h.rooms[edition] = room
		go h.run(ctx, edition, room)
	}
	v := &tallyViewer{frames: make(chan tallyFrame, 1)}
	room.viewers[v] = struct{}{}
	return v, room.last
}

func (h *tallyHub) leave(edition string, v *tallyViewer) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room := h.rooms[edition]
	if room == nil {
		return
	}
	delete(room.viewers, v)
	if len(room.viewers) == 0 { // nobody watching: stop reading the database for this page
		room.stop()
		delete(h.rooms, edition)
	}
}

// run reads the counts for one vote page while anyone is watching it.
func (h *tallyHub) run(ctx context.Context, edition string, room *tallyRoom) {
	t := time.NewTicker(h.interval)
	defer t.Stop()
	for {
		qctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		data, err := h.app.publicTally(qctx, edition)
		cancel()
		h.queries.Add(1)
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("live results %s: %v", edition, err) // viewers keep their last frame; retry next tick
			}
		} else {
			f := frameFor(data)
			h.mu.Lock()
			if room.last == nil || room.last.id != f.id {
				room.last = &f
				for v := range room.viewers {
					select { // replace a frame the viewer has not taken yet
					case <-v.frames:
					default:
					}
					v.frames <- f
				}
			}
			h.mu.Unlock()
		}
		select {
		case <-ctx.Done():
			return
		case <-h.stopping:
			return
		case <-t.C:
		}
	}
}

func (a *App) tallyStream(w http.ResponseWriter, r *http.Request) {
	h := a.tallies
	if _, ok := w.(http.Flusher); !ok {
		writeError(w, 500, "no_stream", "Streaming is not supported.")
		return
	}
	edition := r.PathValue("e")
	if !uuidPattern.MatchString(edition) {
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	var exists bool
	if err := a.db.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM editions WHERE id = $1)`, edition).Scan(&exists); err != nil {
		fail(w, r, err)
		return
	} else if !exists {
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	if h.conns.Add(1) > h.maxConns {
		h.conns.Add(-1)
		w.Header().Set("Retry-After", "30")
		writeError(w, 503, "busy", "Live results are busy; the page refreshes them every 30 seconds instead.")
		return
	}
	defer h.conns.Add(-1)

	viewer, current := h.join(edition)
	defer h.leave(edition, viewer)

	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	send := func(text string) bool {
		_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second)) // a stuck connection is dropped
		if _, err := fmt.Fprint(w, text); err != nil {
			return false
		}
		return rc.Flush() == nil
	}
	if !send("retry: 5000\n\n") {
		return
	}
	lastSent := r.Header.Get("Last-Event-ID")
	sendFrame := func(f tallyFrame) bool {
		if f.id == lastSent {
			return true
		}
		lastSent = f.id
		return send(fmt.Sprintf("id: %s\nevent: tallies\ndata: %s\n\n", f.id, f.data))
	}
	if current != nil && !sendFrame(*current) {
		return
	}
	ping := time.NewTicker(15 * time.Second) // keeps proxies from closing a quiet stream
	defer ping.Stop()
	deadline := time.NewTimer(30 * time.Minute) // spreads reconnections out over time
	defer deadline.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-h.stopping:
			return
		case <-deadline.C:
			return
		case <-ping.C:
			if !send(": ping\n\n") {
				return
			}
		case f := <-viewer.frames:
			if !sendFrame(f) {
				return
			}
		}
	}
}
