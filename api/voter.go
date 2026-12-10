package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (a *App) voterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/auth/voter/csrf", a.csrfToken)
	mux.HandleFunc("GET /api/v1/auth/voter/google/start", a.googleStart)
	mux.HandleFunc("GET /api/v1/auth/voter/google/callback", a.googleCallback)
	mux.HandleFunc("GET /api/v1/auth/voter/me", func(w http.ResponseWriter, r *http.Request) {
		id := a.sessionSubject(r, "voter")
		if id == "" {
			writeError(w, 401, "unauthorized", "Sign in to vote.")
			return
		}
		out, err := a.one(r.Context(), `SELECT json_build_object('id', id, 'email', email, 'name', name, 'picture_url', picture_url) FROM voters WHERE id = $1`, id)
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	})
	mux.HandleFunc("POST /api/v1/auth/voter/logout", func(w http.ResponseWriter, r *http.Request) {
		a.endSession(r.Context(), w, r, "voter")
		writeJSON(w, 200, map[string]string{"status": "signed_out"})
	})
	mux.HandleFunc("GET /api/v1/voter/voting/eligibility", a.withVoter(func(w http.ResponseWriter, r *http.Request, voter string) {
		writeJSON(w, 200, a.eligibility(r.Context(), a.db, voter, r.URL.Query().Get("category_id")))
	}))
	mux.HandleFunc("POST /api/v1/voter/voting/votes", a.withVoter(a.castVote))
	mux.HandleFunc("GET /api/v1/voter/voting/confirmation/{id}", a.withVoter(func(w http.ResponseWriter, r *http.Request, voter string) {
		out, err := a.one(r.Context(), `SELECT json_build_object('vote_id', v.id, 'cast_at_utc', v.cast_at,
			'confirmation_url', '/vote?confirmation=' || v.id, 'category_id', c.id, 'category', c.name,
			'nominee_id', n.id, 'nominee', nominee_label(n.name, n.work_title))
			FROM votes v JOIN categories c ON c.id = v.category_id JOIN nominees n ON n.id = v.nominee_id
			WHERE v.id = $1 AND v.voter_id = $2`, r.PathValue("id"), voter)
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	}))
}

func (a *App) withVoter(h func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := a.sessionSubject(r, "voter")
		if id == "" {
			writeError(w, 401, "unauthorized", "Sign in to vote.")
			return
		}
		h(w, r, id)
	}
}

type queryer interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

const voteCooldown = 24 * time.Hour

// votesPerVoterPerMinute stops floods from one account (a var so the concurrency tests can lift it).
var votesPerVoterPerMinute = 20

// eligibilityResult answers "can this voter vote in this category now?", with the times behind the answer.
// Times come from the database clock (UTC), so every API instance agrees.
type eligibilityResult struct {
	CanVote          bool       `json:"can_vote"`
	Reason           string     `json:"reason"`
	CategoryID       string     `json:"category_id"`
	LastVoteAt       *time.Time `json:"last_vote_at_utc"`
	Next             *time.Time `json:"next_eligible_at_utc"`
	SecondsRemaining int64      `json:"seconds_remaining"`
	ServerTime       time.Time  `json:"server_time_utc"`
	TZ               string     `json:"timezone"`
}

// eligibility applies the rules: the vote page is open and inside its opening and closing times, the voter
// is active, and the voter has no valid vote in this category in the last 24 hours (rolling, per category).
func (a *App) eligibility(ctx context.Context, q queryer, voter, category string) eligibilityResult {
	res := eligibilityResult{TZ: "Africa/Kampala", CategoryID: category, ServerTime: time.Now().UTC()}
	if !uuidPattern.MatchString(category) {
		res.Reason = "not_found"
		return res
	}
	var state, status string
	var last *time.Time
	var now time.Time
	err := q.QueryRow(ctx, `SELECT edition_state(e.voting_state, e.voting_opens_at_utc, e.voting_closes_at_utc), vr.status,
		(SELECT max(cast_at) FROM votes WHERE voter_id = vr.id AND category_id = c.id AND invalidated_at IS NULL), now()
		FROM categories c JOIN editions e ON e.id = c.edition_id, voters vr WHERE c.id = $1 AND vr.id = $2`, category, voter).Scan(&state, &status, &last, &now)
	if err != nil {
		res.Reason = "not_found"
		return res
	}
	res.ServerTime = now.UTC()
	if last != nil {
		at := last.UTC()
		res.LastVoteAt = &at
	}
	switch {
	case state == "paused":
		res.Reason = "paused"
	case state == "closed":
		res.Reason = "closed"
	case state != "open":
		res.Reason = "not_open"
	case status != "active":
		res.Reason = "voter_inactive"
	case last != nil && now.Sub(*last) < voteCooldown:
		next := last.Add(voteCooldown).UTC()
		res.Reason, res.Next = "cooldown", &next
		res.SecondsRemaining = int64(next.Sub(now).Seconds() + 0.999) // round up: never "0 s left" while still blocked
	default:
		res.CanVote, res.Reason = true, "eligible"
	}
	return res
}

var refusal = map[string]string{
	"cooldown":       "You have already voted in this category. You can vote in it again 24 hours after your last vote.",
	"paused":         "Voting is paused. Please try again later.",
	"closed":         "Voting has closed.",
	"not_open":       "Voting has not opened yet.",
	"voter_inactive": "This voter account cannot vote.",
	"not_found":      "That category was not found.",
}

// castVote records one vote. Every rule is checked here, inside one transaction, whatever the page showed.
//
// Concurrency: the transaction first takes Postgres advisory locks on (voter, idempotency key) and then on
// (voter, category), always in that order. The locks live in the database, so two requests on different
// API instances wait for each other: the second one sees the first one's committed vote and is refused.
func (a *App) castVote(w http.ResponseWriter, r *http.Request, voter string) {
	// Per voter, not per IP: many phones share one mobile-network address. The 24-hour rule bounds real
	// votes; this only stops floods from one account.
	if a.limitedKey(w, "vote-voter|"+voter, votesPerVoterPerMinute, time.Minute) {
		return
	}
	body, err := readJSON(r)
	if err != nil {
		writeError(w, 400, "invalid", "The request could not be read.")
		return
	}
	category, nominee := str(body, "category_id"), str(body, "nominee_id")
	if !uuidPattern.MatchString(category) || !uuidPattern.MatchString(nominee) {
		writeError(w, 400, "invalid", "Choose a nominee to vote for.")
		return
	}
	key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if len(key) < 8 || len(key) > 200 {
		writeError(w, 400, "idempotency_key", "Missing Idempotency-Key header.")
		return
	}
	sum := sha256.Sum256([]byte(category + "|" + nominee))
	requestHash := hex.EncodeToString(sum[:])

	ctx := r.Context()
	unavailable := func(err error) {
		log.Printf("vote not recorded (voter %s): %v", voter, err)
		w.Header().Set("Retry-After", "5")
		writeError(w, 503, "vote_not_recorded", "Your vote was not recorded. Please try again.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		unavailable(err)
		return
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':key:' || $2, 0)),
		pg_advisory_xact_lock(hashtextextended($1 || ':' || $3, 0))`, voter, key, category); err != nil {
		unavailable(err)
		return
	}
	reply := func(voteID string, cast time.Time) {
		writeJSON(w, 201, map[string]any{"vote_id": voteID, "category_id": category, "cast_at_utc": cast.UTC(),
			"next_eligible_at_utc": cast.Add(voteCooldown).UTC(), "confirmation_url": "/vote?confirmation=" + voteID})
	}

	// The same request again (double tap, retry after a timeout): answer with the vote already recorded.
	var prevID string
	var prevAt time.Time
	var prevHash *string
	err = tx.QueryRow(ctx, `SELECT v.id, v.cast_at, i.request_hash FROM vote_idempotency i JOIN votes v ON v.id = i.vote_id
		WHERE i.voter_id = $1 AND i.key = $2`, voter, key).Scan(&prevID, &prevAt, &prevHash)
	if err == nil {
		if prevHash != nil && *prevHash != requestHash {
			writeError(w, 422, "idempotency_mismatch", "This request key was already used for a different vote.")
			return
		}
		w.Header().Set("Idempotent-Replayed", "true")
		reply(prevID, prevAt)
		return
	} else if err != pgx.ErrNoRows {
		unavailable(err)
		return
	}

	var withdrawn bool
	err = tx.QueryRow(ctx, `SELECT withdrawn FROM nominees WHERE id = $1 AND category_id = $2`, nominee, category).Scan(&withdrawn)
	if err == pgx.ErrNoRows {
		writeError(w, 404, "not_found", "That nominee is not in this category.")
		return
	} else if err != nil {
		unavailable(err)
		return
	}
	if withdrawn {
		writeError(w, 409, "nominee_withdrawn", "This nominee has been withdrawn and cannot receive votes.")
		return
	}
	check := a.eligibility(ctx, tx, voter, category)
	if !check.CanVote {
		status := 409
		if check.Reason == "not_found" {
			status = 404
		}
		writeJSON(w, status, map[string]any{
			"error":       map[string]string{"code": check.Reason, "message": refusal[check.Reason]},
			"category_id": category, "last_vote_at_utc": check.LastVoteAt, "next_eligible_at_utc": check.Next,
			"seconds_remaining": check.SecondsRemaining, "server_time_utc": check.ServerTime,
		})
		return
	}
	var id string
	var at time.Time
	if err := tx.QueryRow(ctx, `INSERT INTO votes (voter_id, category_id, nominee_id) VALUES ($1, $2, $3) RETURNING id, cast_at`, voter, category, nominee).Scan(&id, &at); err != nil {
		unavailable(err)
		return
	}
	if _, err := tx.Exec(ctx, `INSERT INTO vote_idempotency (voter_id, key, vote_id, request_hash) VALUES ($1, $2, $3, $4)`, voter, key, id, requestHash); err != nil {
		unavailable(err)
		return
	}
	// Only a confirmed commit is reported as a vote. If the commit's outcome is unknown the client retries
	// with the same key and gets either the recorded vote or a clean second attempt, never two votes.
	if err := tx.Commit(ctx); err != nil {
		unavailable(err)
		return
	}
	reply(id, at)
}
