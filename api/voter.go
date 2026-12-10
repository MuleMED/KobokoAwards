package main

import (
	"context"
	"encoding/json"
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

type eligibilityResult struct {
	CanVote bool       `json:"can_vote"`
	Reason  string     `json:"reason"`
	Next    *time.Time `json:"next_eligible_at_utc"`
	TZ      string     `json:"timezone"`
}

// eligibility applies the rules: voting open, voter active, one vote per category per rolling 24 hours.
func (a *App) eligibility(ctx context.Context, q queryer, voter, category string) eligibilityResult {
	res := eligibilityResult{TZ: "Africa/Kampala"}
	var state, status string
	var last *time.Time
	err := q.QueryRow(ctx, `SELECT edition_state(e.voting_state, e.voting_closes_at_utc), vr.status,
		(SELECT max(cast_at) FROM votes WHERE voter_id = vr.id AND category_id = c.id)
		FROM categories c JOIN editions e ON e.id = c.edition_id, voters vr WHERE c.id = $1 AND vr.id = $2`, category, voter).Scan(&state, &status, &last)
	switch {
	case err != nil:
		res.Reason = "not_found"
	case state == "paused":
		res.Reason = "paused"
	case state == "closed":
		res.Reason = "closed"
	case state != "open":
		res.Reason = "not_open"
	case status != "active":
		res.Reason = "voter_inactive"
	case last != nil && time.Since(*last) < 24*time.Hour:
		next := last.Add(24 * time.Hour).UTC()
		res.Reason, res.Next = "cooldown", &next
	default:
		res.CanVote, res.Reason = true, "eligible"
	}
	return res
}

func (a *App) castVote(w http.ResponseWriter, r *http.Request, voter string) {
	if a.limited(w, r, "vote", 30, time.Minute) {
		return
	}
	body, err := readJSON(r)
	if err != nil {
		writeError(w, 400, "invalid", "The request could not be read.")
		return
	}
	category, nominee := str(body, "category_id"), str(body, "nominee_id")
	key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if key == "" || len(key) > 200 {
		writeError(w, 400, "idempotency_key", "Missing Idempotency-Key header.")
		return
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		fail(w, r, err)
		return
	}
	defer tx.Rollback(ctx)
	// One voter + category at a time, so two quick clicks cannot both pass the 24-hour check.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))`, voter, category); err != nil {
		fail(w, r, err)
		return
	}
	reply := func(status int, voteID string, cast time.Time) {
		writeJSON(w, status, map[string]any{"vote_id": voteID, "cast_at_utc": cast.UTC(), "confirmation_url": "/vote?confirmation=" + voteID})
	}
	var prevID string
	var prevAt time.Time
	if err := tx.QueryRow(ctx, `SELECT v.id, v.cast_at FROM vote_idempotency i JOIN votes v ON v.id = i.vote_id WHERE i.voter_id = $1 AND i.key = $2`, voter, key).Scan(&prevID, &prevAt); err == nil {
		reply(201, prevID, prevAt)
		return
	}
	var ok bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM nominees WHERE id = $1 AND category_id = $2)`, nominee, category).Scan(&ok); err != nil || !ok {
		writeError(w, 404, "not_found", "That nominee is not in this category.")
		return
	}
	check := a.eligibility(ctx, tx, voter, category)
	if !check.CanVote {
		writeJSON(w, 409, map[string]any{"error": map[string]string{"code": check.Reason, "message": "You cannot vote in this category right now."}, "next_eligible_at_utc": check.Next})
		return
	}
	var id string
	var at time.Time
	if err := tx.QueryRow(ctx, `INSERT INTO votes (voter_id, category_id, nominee_id) VALUES ($1, $2, $3) RETURNING id, cast_at`, voter, category, nominee).Scan(&id, &at); err != nil {
		fail(w, r, err)
		return
	}
	if _, err := tx.Exec(ctx, `INSERT INTO vote_idempotency (voter_id, key, vote_id) VALUES ($1, $2, $3)`, voter, key, id); err != nil {
		fail(w, r, err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(w, r, err)
		return
	}
	reply(201, id, at)
}

