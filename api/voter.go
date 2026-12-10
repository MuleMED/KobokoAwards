package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const oauthCookie = "kea_oauth"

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
		out, err := a.one(r.Context(), `SELECT json_build_object('id', id, 'email', email) FROM voters WHERE id = $1`, id)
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

// ---------- Google sign-in ----------

// safeReturn keeps the post-sign-in redirect on this website.
func safeReturn(path string) string {
	if !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") || strings.Contains(path, "\\") {
		return "/vote"
	}
	return path
}

func (a *App) googleStart(w http.ResponseWriter, r *http.Request) {
	back := safeReturn(r.URL.Query().Get("return"))
	if a.cfg.GoogleClientID == "" || a.cfg.GoogleClientSecret == "" {
		if !a.cfg.DevVoterLogin {
			http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
			return
		}
		// Local development only (DEV_VOTER_LOGIN=true, never in production): a test voter.
		if err := a.signInVoter(r.Context(), w, "dev.voter@example.invalid", ""); err != nil {
			fail(w, r, err)
			return
		}
		http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
		return
	}
	state := randomToken()
	a.setCookie(w, oauthCookie, state+"|"+url.QueryEscape(back), 10*time.Minute, true)
	q := url.Values{
		"client_id":     {a.cfg.GoogleClientID},
		"redirect_uri":  {a.cfg.APIPublicURL + "/auth/voter/google/callback"},
		"response_type": {"code"},
		"scope":         {"openid email"},
		"state":         {state},
		"prompt":        {"select_account"},
	}
	http.Redirect(w, r, "https://accounts.google.com/o/oauth2/v2/auth?"+q.Encode(), http.StatusFound)
}

func (a *App) googleCallback(w http.ResponseWriter, r *http.Request) {
	c, err := r.Cookie(oauthCookie)
	a.setCookie(w, oauthCookie, "", -1, true)
	if err != nil {
		http.Redirect(w, r, a.cfg.SiteURL+"/vote", http.StatusFound)
		return
	}
	state, back, _ := strings.Cut(c.Value, "|")
	back, _ = url.QueryUnescape(back)
	back = safeReturn(back)
	if r.URL.Query().Get("state") != state || r.URL.Query().Get("code") == "" {
		http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
		return
	}
	email, sub, err := a.googleIdentity(r.Context(), r.URL.Query().Get("code"))
	if err != nil {
		http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
		return
	}
	if err := a.signInVoter(r.Context(), w, email, sub); err != nil {
		fail(w, r, err)
		return
	}
	http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
}

// googleIdentity exchanges the code and reads the verified email from Google over TLS.
func (a *App) googleIdentity(ctx context.Context, code string) (email, sub string, err error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	form := url.Values{
		"code": {code}, "client_id": {a.cfg.GoogleClientID}, "client_secret": {a.cfg.GoogleClientSecret},
		"redirect_uri": {a.cfg.APIPublicURL + "/auth/voter/google/callback"}, "grant_type": {"authorization_code"},
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(res.Body).Decode(&tok); err != nil || tok.AccessToken == "" {
		return "", "", errFailed("google token exchange failed")
	}
	req, _ = http.NewRequestWithContext(ctx, http.MethodGet, "https://openidconnect.googleapis.com/v1/userinfo", nil)
	req.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	res2, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer res2.Body.Close()
	var info struct {
		Sub           string `json:"sub"`
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
	}
	if err := json.NewDecoder(res2.Body).Decode(&info); err != nil || info.Email == "" || !info.EmailVerified {
		return "", "", errFailed("google account has no verified email")
	}
	return strings.ToLower(info.Email), info.Sub, nil
}

type errFailed string

func (e errFailed) Error() string { return string(e) }

func (a *App) signInVoter(ctx context.Context, w http.ResponseWriter, email, sub string) error {
	var id string
	err := a.db.QueryRow(ctx, `INSERT INTO voters (email, google_sub) VALUES ($1, $2)
		ON CONFLICT (email) DO UPDATE SET google_sub = coalesce(voters.google_sub, EXCLUDED.google_sub) RETURNING id`, email, nullable(sub)).Scan(&id)
	if err != nil {
		return err
	}
	return a.startSession(ctx, w, "voter", id)
}
