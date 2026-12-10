package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"fmt"
	"log"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type adminUser struct {
	ID, Name, Email, Role string
}

const adminCols = `id, name, username, email, phone, avatar_url, role, status`
const editionCols = `id, name, slug, year, description, logo_url, edition_state(voting_state, voting_opens_at_utc, voting_closes_at_utc) AS voting_state,
	voting_opens_at_utc, voting_closes_at_utc, show_public_results, nominations_open, sponsor_placement,
	published_at_utc, has_unpublished_changes, winners_published, cover_url,
	theme_text_color, theme_bg_color, theme_template, theme_background, event_title, event_at_utc, event_venue, watch_url`
const categoryCols = `id, edition_id, name, description, nominee_kind, display_order`
const nomineeCols = `id, category_id, name, work_title, bio, image_url, details, links, display_order, withdrawn`
const sponsorCols = `id, edition_id, name, logo_url, website_url, description, tier, visible, display_order`
const postCols = `id, slug, title, excerpt, body, cover_image_url, post_type, status, visibility, pinned, author,
	publish_at AS publish_at_utc, updated_at AS updated_at_utc`
const voterViewSQL = `SELECT vr.id, vr.email, count(v.id)::int AS votes, min(v.cast_at) AS first_vote_at_utc, max(v.cast_at) AS last_vote_at_utc, vr.status, vr.flagged
	FROM voters vr LEFT JOIN votes v ON v.voter_id = vr.id`

// withAdmin answers 401 when signed out and passes the signed-in admin on.
func (a *App) withAdmin(h func(http.ResponseWriter, *http.Request, adminUser)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := a.sessionSubject(r, "admin")
		var me adminUser
		if id == "" || a.db.QueryRow(r.Context(), `SELECT id, name, email, role FROM admins WHERE id = $1 AND status = 'active'`, id).Scan(&me.ID, &me.Name, &me.Email, &me.Role) != nil {
			writeError(w, 401, "unauthorized", "Sign in to continue.")
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), ipKey{}, a.clientIP(r))), me)
	}
}

func (a *App) audit(ctx context.Context, me adminUser, action, target string) {
	a.auditDetail(ctx, nil, me, action, target, nil)
}

// auditDetail records an admin action with structured detail (counts, reasons) and the request's IP.
// Given a transaction, the entry commits or rolls back with the action itself.
func (a *App) auditDetail(ctx context.Context, tx pgx.Tx, me adminUser, action, target string, detail map[string]any) error {
	var raw any
	if detail != nil {
		b, _ := json.Marshal(detail)
		raw = string(b)
	}
	ip, _ := ctx.Value(ipKey{}).(string)
	const sql = `INSERT INTO audit_log (admin_id, action, target, detail, ip) VALUES ($1, $2, $3, $4::jsonb, $5)`
	var err error
	if tx != nil {
		_, err = tx.Exec(ctx, sql, me.ID, action, target, raw, nullable(ip))
	} else {
		_, err = a.db.Exec(ctx, sql, me.ID, action, target, raw, nullable(ip))
	}
	if err != nil {
		log.Printf("audit %s %s: %v", action, target, err)
	}
	return err
}

type ipKey struct{}

// hasVotes answers 409 when a delete was refused because votes point at the row (votes are never deleted
// as a side effect; withdraw the nominee or invalidate the votes instead).
func hasVotes(w http.ResponseWriter, err error, what string) bool {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23503" && strings.HasPrefix(pg.ConstraintName, "votes_") {
		writeError(w, 409, "has_votes", what+" already has votes, so it cannot be deleted. Votes are kept for the record. To take a nominee out of voting, withdraw them instead.")
		return true
	}
	return false
}

// respondRow writes one row of `SELECT cols FROM table WHERE id = $1` as JSON.
func (a *App) respondRow(w http.ResponseWriter, r *http.Request, status int, sql string, args ...any) {
	out, err := a.one(r.Context(), `SELECT row_to_json(x) FROM (`+sql+`) x`, args...)
	if err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, status, json.RawMessage(out))
}

type field struct {
	column string
	kind   string // text, nulltext, bool, int, time, json, enum:a|b
}

// update applies the whitelisted fields present in body to one row. It returns false (and answers) on bad input.
func (a *App) update(w http.ResponseWriter, r *http.Request, table, id string, body map[string]any, fields map[string]field) bool {
	sets, args := []string{}, []any{}
	for key, f := range fields {
		raw, ok := body[key]
		if !ok {
			continue
		}
		var value any
		switch {
		case f.kind == "text":
			s, _ := raw.(string)
			if strings.TrimSpace(s) == "" {
				writeError(w, 400, "invalid", fmt.Sprintf("%s cannot be empty.", key))
				return false
			}
			value = strings.TrimSpace(s)
		case f.kind == "nulltext" || f.kind == "time":
			s, _ := raw.(string)
			value = nullable(strings.TrimSpace(s))
			if f.kind == "time" && value != nil {
				if _, err := time.Parse(time.RFC3339, s); err != nil {
					writeError(w, 400, "invalid", fmt.Sprintf("%s must be a date and time.", key))
					return false
				}
			}
		case f.kind == "color":
			s, _ := raw.(string)
			if !colorPattern.MatchString(s) {
				writeError(w, 400, "invalid", fmt.Sprintf("%s must be a colour like #343c56.", key))
				return false
			}
			value = strings.ToLower(s)
		case f.kind == "url":
			s, _ := raw.(string)
			s = strings.TrimSpace(s)
			if s != "" && !urlPattern.MatchString(s) {
				writeError(w, 400, "invalid_url", "Enter a full web address starting with https://.")
				return false
			}
			value = nullable(s)
		case f.kind == "plain":
			s, _ := raw.(string)
			value = s
		case f.kind == "bool":
			b, ok := raw.(bool)
			if !ok {
				writeError(w, 400, "invalid", fmt.Sprintf("%s must be true or false.", key))
				return false
			}
			value = b
		case f.kind == "json":
			b, _ := json.Marshal(raw)
			if string(b) == "null" {
				b = []byte("[]")
			}
			value = string(b)
		case strings.HasPrefix(f.kind, "enum:"):
			s, _ := raw.(string)
			if !contains(strings.Split(strings.TrimPrefix(f.kind, "enum:"), "|"), s) {
				writeError(w, 400, "invalid", fmt.Sprintf("%s has an unknown value.", key))
				return false
			}
			value = s
		}
		args = append(args, value)
		cast := ""
		if f.kind == "json" {
			cast = "::jsonb"
		}
		sets = append(sets, fmt.Sprintf("%s = $%d%s", f.column, len(args), cast))
	}
	if len(sets) == 0 {
		return true
	}
	args = append(args, id)
	tag, err := a.db.Exec(r.Context(), fmt.Sprintf("UPDATE %s SET %s WHERE id = $%d", table, strings.Join(sets, ", "), len(args)), args...)
	if isUnique(err) {
		writeError(w, 409, "taken", "That value is already used. Choose a different one.")
		return false
	}
	if err != nil {
		fail(w, r, err)
		return false
	}
	if tag.RowsAffected() == 0 {
		writeError(w, 404, "not_found", "Not found.")
		return false
	}
	return true
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// touch marks a vote page as having unpublished changes.
func (a *App) touch(ctx context.Context, sql string, args ...any) {
	_, _ = a.db.Exec(ctx, `UPDATE editions SET has_unpublished_changes = true WHERE id = (`+sql+`)`, args...)
}

var urlPattern = regexp.MustCompile(`^https?://[^\s]+\.[^\s]+$`)
var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// nomineePlatforms are the profile links a nominee can have, shown as icons on their public profile.
var nomineePlatforms = []string{"youtube", "spotify", "apple_music", "audiomack", "boomplay", "tiktok", "instagram", "facebook", "x", "website"}

// nomineeLinks keeps the known platforms with a full web address and drops empty ones.
// It returns the JSON to store, or a message for the admin when an address is not valid.
func nomineeLinks(raw any) (string, string) {
	in, _ := raw.(map[string]any)
	out := map[string]string{}
	for _, key := range nomineePlatforms {
		s, _ := in[key].(string)
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		if !urlPattern.MatchString(s) || len(s) > 500 {
			return "", "Each link must be a full web address starting with https://."
		}
		out[key] = s
	}
	b, _ := json.Marshal(out)
	return string(b), ""
}

var colorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (a *App) adminRoutes(mux *http.ServeMux) {
	h := func(pattern string, fn func(http.ResponseWriter, *http.Request, adminUser)) {
		mux.HandleFunc(pattern, a.withAdmin(fn))
	}

	// ----- session -----
	mux.HandleFunc("GET /api/v1/auth/admin/csrf", a.csrfToken)
	mux.HandleFunc("POST /api/v1/auth/admin/login", a.adminLogin)
	mux.HandleFunc("POST /api/v1/auth/admin/logout", func(w http.ResponseWriter, r *http.Request) {
		a.endSession(r.Context(), w, r, "admin")
		writeJSON(w, 204, nil)
	})
	mux.HandleFunc("POST /api/v1/auth/admin/password-reset", a.passwordReset)
	mux.HandleFunc("POST /api/v1/auth/admin/password-reset/confirm", a.passwordResetConfirm)
	h("GET /api/v1/auth/admin/me", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.respondRow(w, r, 200, `SELECT `+adminCols+` FROM admins WHERE id = $1`, me.ID)
	})

	// ----- own account -----
	h("PATCH /api/v1/admin/account", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, err := readJSON(r)
		if err != nil {
			writeError(w, 400, "invalid", "The request could not be read.")
			return
		}
		if e, ok := body["email"].(string); ok {
			if _, err := mail.ParseAddress(e); err != nil {
				writeError(w, 400, "invalid", "Enter a valid email address.")
				return
			}
			body["email"] = strings.ToLower(strings.TrimSpace(e))
		}
		var taken bool
		_ = a.db.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM admins WHERE email = $1 AND id <> $2)`, body["email"], me.ID).Scan(&taken)
		if taken {
			writeError(w, 409, "email_taken", "Another administrator already uses that email.")
			return
		}
		if !a.update(w, r, "admins", me.ID, body, map[string]field{
			"name": {"name", "text"}, "username": {"username", "text"}, "email": {"email", "text"},
			"phone": {"phone", "nulltext"}, "avatar_url": {"avatar_url", "nulltext"},
		}) {
			return
		}
		a.respondRow(w, r, 200, `SELECT `+adminCols+` FROM admins WHERE id = $1`, me.ID)
	})
	h("POST /api/v1/admin/account/password", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		var hash *string
		_ = a.db.QueryRow(r.Context(), `SELECT password_hash FROM admins WHERE id = $1`, me.ID).Scan(&hash)
		current, _ := body["current_password"].(string)
		next, _ := body["new_password"].(string)
		if !checkPassword(hash, current) {
			writeError(w, 400, "wrong_password", "Your current password is not correct.")
			return
		}
		if len(next) < 12 {
			writeError(w, 400, "weak_password", "Use at least 12 characters.")
			return
		}
		newHash, err := hashPassword(next)
		if err != nil {
			fail(w, r, err)
			return
		}
		_, _ = a.db.Exec(r.Context(), `UPDATE admins SET password_hash = $1 WHERE id = $2`, newHash, me.ID)
		a.audit(r.Context(), me, "password.change", me.ID)
		writeJSON(w, 204, nil)
	})
	h("POST /api/v1/admin/uploads", a.upload)

	// ----- vote pages -----
	h("GET /api/v1/admin/editions", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT `+editionCols+` FROM editions ORDER BY created_at`)
	})
	h("POST /api/v1/admin/editions", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, err := readJSON(r)
		if err != nil {
			writeError(w, 400, "invalid", "The request could not be read.")
			return
		}
		name := str(body, "name")
		slug := slugify(str(body, "slug"))
		if slug == "" {
			slug = slugify(name)
		}
		year, _ := body["year"].(float64)
		if name == "" || slug == "" {
			writeError(w, 400, "invalid", "Give the vote page a name.")
			return
		}
		if year < 2000 || year > 2100 || year != float64(int(year)) {
			writeError(w, 400, "invalid", "Enter the year as four digits, for example 2027.")
			return
		}
		var id string
		// The live event defaults to 31 December of the edition's year, 19:00 EAT.
		err = a.db.QueryRow(r.Context(), `INSERT INTO editions (name, slug, year, description, logo_url, voting_opens_at_utc, voting_closes_at_utc, event_at_utc)
			VALUES ($1, $2, $3, $4, '/kea-logo.png', $5, $6, make_timestamptz($3, 12, 31, 19, 0, 0, 'Africa/Kampala')) RETURNING id`,
			name, slug, int(year), nullable(str(body, "description")), nullable(str(body, "voting_opens_at_utc")), nullable(str(body, "voting_closes_at_utc"))).Scan(&id)
		if isUnique(err) {
			writeError(w, 409, "slug_taken", "Another vote page already uses that web address. Choose a different one.")
			return
		}
		if err != nil {
			fail(w, r, err)
			return
		}
		a.audit(r.Context(), me, "edition.create", id)
		a.respondRow(w, r, 201, `SELECT `+editionCols+` FROM editions WHERE id = $1`, id)
	})
	h("GET /api/v1/admin/editions/{e}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.respondRow(w, r, 200, `SELECT `+editionCols+` FROM editions WHERE id = $1`, r.PathValue("e"))
	})
	h("PATCH /api/v1/admin/editions/{e}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, err := readJSON(r)
		if err != nil {
			writeError(w, 400, "invalid", "The request could not be read.")
			return
		}
		if s, ok := body["slug"].(string); ok {
			body["slug"] = slugify(s)
		}
		if o, c := str(body, "voting_opens_at_utc"), str(body, "voting_closes_at_utc"); o != "" && c != "" && o >= c {
			writeError(w, 400, "invalid", "Closing time must be after opening time.")
			return
		}
		e := r.PathValue("e")
		if !a.update(w, r, "editions", e, body, map[string]field{
			"name": {"name", "text"}, "slug": {"slug", "text"}, "description": {"description", "nulltext"}, "logo_url": {"logo_url", "nulltext"},
			"voting_opens_at_utc": {"voting_opens_at_utc", "time"}, "voting_closes_at_utc": {"voting_closes_at_utc", "time"},
			"show_public_results": {"show_public_results", "bool"}, "nominations_open": {"nominations_open", "bool"},
			"sponsor_placement": {"sponsor_placement", "enum:hero|footer|both"},
			"cover_url":         {"cover_url", "nulltext"},
			"theme_text_color":  {"theme_text_color", "color"}, "theme_bg_color": {"theme_bg_color", "color"},
			"theme_template":   {"theme_template", "enum:cards|progress|grid"},
			"theme_background": {"theme_background", "enum:none|gradient|ocean|wave|stripes|sunset|purple|rainbow"},
			"event_title":      {"event_title", "nulltext"}, "event_at_utc": {"event_at_utc", "time"},
			"event_venue": {"event_venue", "nulltext"}, "watch_url": {"watch_url", "url"},
		}) {
			return
		}
		a.touch(r.Context(), `SELECT $1::uuid`, e)
		a.audit(r.Context(), me, "edition.update", e)
		a.respondRow(w, r, 200, `SELECT `+editionCols+` FROM editions WHERE id = $1`, e)
	})
	h("DELETE /api/v1/admin/editions/{e}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		if me.Role != "super_admin" {
			writeError(w, 403, "forbidden", "Only the Super Admin can delete a vote page.")
			return
		}
		if !a.confirmPassword(w, r, me) {
			return
		}
		// ?with=everything also deletes the sponsors on this page's scrolling board. Without it the sponsors
		// are kept, unlinked. News, gallery and site content never belong to a vote page and are never touched.
		everything := r.URL.Query().Get("with") == "everything"
		e := r.PathValue("e")
		tx, err := a.db.Begin(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		defer tx.Rollback(r.Context())
		if everything {
			if _, err := tx.Exec(r.Context(), `DELETE FROM sponsors WHERE edition_id = $1`, e); err != nil {
				fail(w, r, err)
				return
			}
		} else {
			// Page-specific copies of site content become the site-wide copy where none exists yet.
			if _, err := tx.Exec(r.Context(), `UPDATE site_content s SET edition_id = NULL WHERE s.edition_id = $1
				AND NOT EXISTS (SELECT 1 FROM site_content g WHERE g.edition_id IS NULL AND g.content_key = s.content_key)`, e); err != nil {
				fail(w, r, err)
				return
			}
		}
		// Deleting a whole vote page is the one way votes are removed: Super Admin, password, and the
		// number of votes removed is written to the audit log in the same transaction.
		var name string
		if err := tx.QueryRow(r.Context(), `SELECT name FROM editions WHERE id = $1`, e).Scan(&name); err != nil {
			fail(w, r, err)
			return
		}
		votes, err := tx.Exec(r.Context(), `DELETE FROM votes v USING categories c WHERE v.category_id = c.id AND c.edition_id = $1`, e)
		if err != nil {
			fail(w, r, err)
			return
		}
		if _, err := tx.Exec(r.Context(), `DELETE FROM editions WHERE id = $1`, e); err != nil {
			fail(w, r, err)
			return
		}
		action := "edition.delete"
		if everything {
			action = "edition.delete_everything"
		}
		if err := a.auditDetail(r.Context(), tx, me, action, e, map[string]any{"name": name, "votes_deleted": votes.RowsAffected()}); err != nil {
			fail(w, r, err)
			return
		}
		if err := tx.Commit(r.Context()); err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 204, nil)
	})
	// Danger zone: clear votes, nominees or categories of one vote page. Each asks for the admin's password.
	h("POST /api/v1/admin/editions/{e}/clear/{what}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		e, what := r.PathValue("e"), r.PathValue("what")
		queries := map[string]string{
			// Votes are invalidated, not deleted: the rows stay for the record, the counts drop to zero.
			"votes": `UPDATE votes v SET invalidated_at = now(), invalidated_by = $2, invalidation_reason = $3
				FROM categories c WHERE v.category_id = c.id AND c.edition_id = $1 AND v.invalidated_at IS NULL`,
			"nominees":   `DELETE FROM nominees n USING categories c WHERE n.category_id = c.id AND c.edition_id = $1`,
			"categories": `DELETE FROM categories WHERE edition_id = $1`,
		}
		sql, ok := queries[what]
		if !ok {
			writeError(w, 404, "not_found", "Not found.")
			return
		}
		if what == "votes" && me.Role != "super_admin" {
			writeError(w, 403, "forbidden", "Only the Super Admin can delete votes.")
			return
		}
		body, _ := readJSON(r)
		reason := str(body, "reason")
		if what == "votes" && len(reason) < 5 {
			writeError(w, 400, "reason_required", "Say why these votes are being cleared (at least 5 characters).")
			return
		}
		r.Body = io.NopCloser(strings.NewReader(mustJSON(body)))
		if !a.confirmPassword(w, r, me) {
			return
		}
		var exists bool
		if err := a.db.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM editions WHERE id = $1)`, e).Scan(&exists); err != nil || !exists {
			writeError(w, 404, "not_found", "Vote page not found.")
			return
		}
		args := []any{e}
		if what == "votes" {
			args = append(args, me.ID, reason)
		}
		tx, err := a.db.Begin(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		defer tx.Rollback(r.Context())
		tag, err := tx.Exec(r.Context(), sql, args...)
		if hasVotes(w, err, "This vote page") {
			return
		} else if err != nil {
			fail(w, r, err)
			return
		}
		detail := map[string]any{"rows": tag.RowsAffected()}
		if what == "votes" {
			detail["reason"] = reason
		}
		if err := a.auditDetail(r.Context(), tx, me, "edition.clear."+what, e, detail); err != nil {
			fail(w, r, err)
			return
		}
		if err := tx.Commit(r.Context()); err != nil {
			fail(w, r, err)
			return
		}
		if what != "votes" {
			a.touch(r.Context(), `SELECT $1::uuid`, e)
		}
		writeJSON(w, 200, map[string]any{"deleted": tag.RowsAffected(), "invalidated": map[bool]int64{true: tag.RowsAffected()}[what == "votes"]})
	})
	h("POST /api/v1/admin/editions/{e}/voting", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		state := str(body, "state")
		if !contains([]string{"open", "paused", "closed"}, state) {
			writeError(w, 400, "invalid", "State must be open, paused or closed.")
			return
		}
		e := r.PathValue("e")
		// Reopening after the closing time has passed would close again at once, so the closing time is cleared.
		if _, err := a.db.Exec(r.Context(), `UPDATE editions SET voting_state = $1,
			voting_closes_at_utc = CASE WHEN $1 = 'open' AND voting_closes_at_utc <= now() THEN NULL ELSE voting_closes_at_utc END WHERE id = $2`, state, e); err != nil {
			fail(w, r, err)
			return
		}
		a.audit(r.Context(), me, "edition.voting."+state, e)
		a.respondRow(w, r, 200, `SELECT `+editionCols+` FROM editions WHERE id = $1`, e)
	})
	h("POST /api/v1/admin/editions/{e}/publish", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		e := r.PathValue("e")
		_, _ = a.db.Exec(r.Context(), `UPDATE editions SET published_at_utc = now(), has_unpublished_changes = false WHERE id = $1`, e)
		a.audit(r.Context(), me, "edition.publish", e)
		a.respondRow(w, r, 200, `SELECT `+editionCols+` FROM editions WHERE id = $1`, e)
	})
	h("POST /api/v1/admin/editions/{e}/winners/publish", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		e := r.PathValue("e")
		_, _ = a.db.Exec(r.Context(), `UPDATE editions SET winners_published = true, winners_published_at = coalesce(winners_published_at, now()) WHERE id = $1`, e)
		a.audit(r.Context(), me, "edition.winners.publish", e)
		a.respondRow(w, r, 200, `SELECT `+editionCols+` FROM editions WHERE id = $1`, e)
	})
	h("GET /api/v1/admin/editions/{e}/stats", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		out, err := a.one(r.Context(), `WITH v AS (SELECT v.* FROM votes v JOIN categories c ON c.id = v.category_id WHERE c.edition_id = $1 AND v.invalidated_at IS NULL)
			SELECT json_build_object(
				'total_votes', (SELECT count(*) FROM v), 'voters', (SELECT count(DISTINCT voter_id) FROM v),
				'categories', (SELECT count(*) FROM categories WHERE edition_id = e.id),
				'nominees', (SELECT count(*) FROM nominees n JOIN categories c ON c.id = n.category_id WHERE c.edition_id = e.id),
				'generated_at_utc', now(),
				'votes_by_hour', (SELECT json_agg(json_build_object('hour_utc', h, 'votes', (SELECT count(*) FROM v WHERE cast_at >= h AND cast_at < h + interval '1 hour')) ORDER BY h)
					FROM generate_series(date_trunc('hour', now()) - interval '14 hours', date_trunc('hour', now()), interval '1 hour') h))
			FROM editions e WHERE e.id = $1`, r.PathValue("e"))
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	})
	h("GET /api/v1/admin/editions/{e}/results", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		out, err := a.one(r.Context(), tallySQL, r.PathValue("e"))
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	})

	// ----- categories and nominees -----
	h("GET /api/v1/admin/editions/{e}/categories", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT `+categoryCols+` FROM categories WHERE edition_id = $1 ORDER BY display_order, name`, r.PathValue("e"))
	})
	h("POST /api/v1/admin/editions/{e}/categories", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		name, kind := str(body, "name"), str(body, "nominee_kind")
		if kind == "" {
			kind = "artist"
		}
		if name == "" || !contains([]string{"artist", "song", "album"}, kind) {
			writeError(w, 400, "invalid", "Give the category a name.")
			return
		}
		var id string
		err := a.db.QueryRow(r.Context(), `INSERT INTO categories (edition_id, name, description, nominee_kind, display_order)
			VALUES ($1, $2, $3, $4, (SELECT count(*) FROM categories WHERE edition_id = $1)) RETURNING id`,
			r.PathValue("e"), name, nullable(str(body, "description")), kind).Scan(&id)
		if err != nil {
			fail(w, r, err)
			return
		}
		a.touch(r.Context(), `SELECT $1::uuid`, r.PathValue("e"))
		a.respondRow(w, r, 201, `SELECT `+categoryCols+` FROM categories WHERE id = $1`, id)
	})
	h("PATCH /api/v1/admin/categories/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		id := r.PathValue("id")
		if !a.update(w, r, "categories", id, body, map[string]field{
			"name": {"name", "text"}, "description": {"description", "nulltext"}, "nominee_kind": {"nominee_kind", "enum:artist|song|album"},
		}) {
			return
		}
		a.touch(r.Context(), `SELECT edition_id FROM categories WHERE id = $1`, id)
		a.respondRow(w, r, 200, `SELECT `+categoryCols+` FROM categories WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/categories/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		id := r.PathValue("id")
		a.touch(r.Context(), `SELECT edition_id FROM categories WHERE id = $1`, id)
		if _, err := a.db.Exec(r.Context(), `DELETE FROM categories WHERE id = $1`, id); hasVotes(w, err, "This category") {
			return
		} else if err != nil {
			fail(w, r, err)
			return
		}
		a.audit(r.Context(), me, "category.delete", id)
		writeJSON(w, 204, nil)
	})
	h("GET /api/v1/admin/editions/{e}/nominees", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT n.id, n.category_id, n.name, n.work_title, n.bio, n.image_url, n.details, n.links, n.display_order
			FROM nominees n JOIN categories c ON c.id = n.category_id WHERE c.edition_id = $1 ORDER BY c.display_order, n.display_order`, r.PathValue("e"))
	})
	h("POST /api/v1/admin/categories/{id}/nominees", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		if str(body, "name") == "" {
			writeError(w, 400, "invalid", "Give the nominee a name.")
			return
		}
		details, _ := json.Marshal(body["details"])
		if string(details) == "null" {
			details = []byte("[]")
		}
		links, msg := nomineeLinks(body["links"])
		if msg != "" {
			writeError(w, 400, "invalid_url", msg)
			return
		}
		cat := r.PathValue("id")
		var id string
		err := a.db.QueryRow(r.Context(), `INSERT INTO nominees (category_id, name, work_title, bio, image_url, details, links, display_order)
			VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, (SELECT count(*) FROM nominees WHERE category_id = $1)) RETURNING id`,
			cat, str(body, "name"), nullable(str(body, "work_title")), nullable(str(body, "bio")), nullable(str(body, "image_url")), string(details), links).Scan(&id)
		if err != nil {
			fail(w, r, err)
			return
		}
		a.touch(r.Context(), `SELECT edition_id FROM categories WHERE id = $1`, cat)
		a.respondRow(w, r, 201, `SELECT `+nomineeCols+` FROM nominees WHERE id = $1`, id)
	})
	h("PUT /api/v1/admin/categories/{id}/nominees/order", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.reorder(w, r, "nominees", "category_id", r.PathValue("id"))
		a.touch(r.Context(), `SELECT edition_id FROM categories WHERE id = $1`, r.PathValue("id"))
	})
	h("PATCH /api/v1/admin/nominees/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		id := r.PathValue("id")
		if raw, ok := body["links"]; ok {
			links, msg := nomineeLinks(raw)
			if msg != "" {
				writeError(w, 400, "invalid_url", msg)
				return
			}
			var clean map[string]string
			_ = json.Unmarshal([]byte(links), &clean)
			body["links"] = clean
		}
		if !a.update(w, r, "nominees", id, body, map[string]field{
			"name": {"name", "text"}, "work_title": {"work_title", "nulltext"}, "bio": {"bio", "nulltext"},
			"image_url": {"image_url", "nulltext"}, "details": {"details", "json"}, "links": {"links", "json"},
			"withdrawn": {"withdrawn", "bool"},
		}) {
			return
		}
		if v, ok := body["withdrawn"].(bool); ok {
			a.auditDetail(r.Context(), nil, me, map[bool]string{true: "nominee.withdraw", false: "nominee.reinstate"}[v], id, nil)
		}
		a.touch(r.Context(), `SELECT c.edition_id FROM nominees n JOIN categories c ON c.id = n.category_id WHERE n.id = $1`, id)
		a.respondRow(w, r, 200, `SELECT `+nomineeCols+` FROM nominees WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/nominees/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		id := r.PathValue("id")
		a.touch(r.Context(), `SELECT c.edition_id FROM nominees n JOIN categories c ON c.id = n.category_id WHERE n.id = $1`, id)
		if _, err := a.db.Exec(r.Context(), `DELETE FROM nominees WHERE id = $1`, id); hasVotes(w, err, "This nominee") {
			return
		} else if err != nil {
			fail(w, r, err)
			return
		}
		a.audit(r.Context(), me, "nominee.delete", id)
		writeJSON(w, 204, nil)
	})

	// ----- voters -----
	h("GET /api/v1/admin/editions/{e}/voters", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT vr.id, vr.email, count(v.id)::int AS votes, min(v.cast_at) AS first_vote_at_utc, max(v.cast_at) AS last_vote_at_utc, vr.status, vr.flagged
			FROM voters vr JOIN votes v ON v.voter_id = vr.id JOIN categories c ON c.id = v.category_id
			WHERE c.edition_id = $1 GROUP BY vr.id ORDER BY max(v.cast_at) DESC`, r.PathValue("e"))
	})
	h("PATCH /api/v1/admin/voters/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		id := r.PathValue("id")
		if !a.update(w, r, "voters", id, body, map[string]field{"status": {"status", "enum:active|blocked"}, "flagged": {"flagged", "bool"}}) {
			return
		}
		if s := str(body, "status"); s == "blocked" {
			_, _ = a.db.Exec(r.Context(), `DELETE FROM sessions WHERE kind = 'voter' AND subject_id = $1`, id)
		}
		a.audit(r.Context(), me, "voter.update", id)
		a.respondRow(w, r, 200, voterViewSQL+` WHERE vr.id = $1 GROUP BY vr.id`, id)
	})

	// Investigating suspicious voting: a voter's votes can be invalidated (kept, not counted) with a reason.
	h("POST /api/v1/admin/voters/{id}/invalidate-votes", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		if me.Role != "super_admin" {
			writeError(w, 403, "forbidden", "Only the Super Admin can invalidate votes.")
			return
		}
		body, _ := readJSON(r)
		reason, edition := str(body, "reason"), str(body, "edition_id")
		if len(reason) < 5 {
			writeError(w, 400, "reason_required", "Say why these votes are being invalidated (at least 5 characters).")
			return
		}
		if edition != "" && !uuidPattern.MatchString(edition) {
			writeError(w, 400, "invalid", "Unknown vote page.")
			return
		}
		r.Body = io.NopCloser(strings.NewReader(mustJSON(body)))
		if !a.confirmPassword(w, r, me) {
			return
		}
		id := r.PathValue("id")
		tx, err := a.db.Begin(r.Context())
		if err != nil {
			fail(w, r, err)
			return
		}
		defer tx.Rollback(r.Context())
		tag, err := tx.Exec(r.Context(), `UPDATE votes v SET invalidated_at = now(), invalidated_by = $2, invalidation_reason = $3
			FROM categories c WHERE v.category_id = c.id AND v.voter_id = $1 AND v.invalidated_at IS NULL
			AND ($4::uuid IS NULL OR c.edition_id = $4::uuid)`, id, me.ID, reason, nullable(edition))
		if err != nil {
			fail(w, r, err)
			return
		}
		if err := a.auditDetail(r.Context(), tx, me, "voter.invalidate_votes", id, map[string]any{"reason": reason, "edition_id": nullable(edition), "votes": tag.RowsAffected()}); err != nil {
			fail(w, r, err)
			return
		}
		if err := tx.Commit(r.Context()); err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, map[string]any{"invalidated": tag.RowsAffected()})
	})

	// ----- public nominations -----
	h("GET /api/v1/admin/editions/{e}/nomination-submissions", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, submissionSQL+` WHERE c.edition_id = $1 AND ($2 = '' OR s.status = $2) ORDER BY s.submitted_at DESC`, r.PathValue("e"), r.URL.Query().Get("status"))
	})
	h("POST /api/v1/admin/nomination-submissions/{id}/{decision}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		decision, id := r.PathValue("decision"), r.PathValue("id")
		if decision != "approve" && decision != "decline" {
			writeError(w, 404, "not_found", "Not found.")
			return
		}
		ctx := r.Context()
		tx, err := a.db.Begin(ctx)
		if err != nil {
			fail(w, r, err)
			return
		}
		defer tx.Rollback(ctx)
		var status, cat, name string
		var work, image *string
		if err := tx.QueryRow(ctx, `SELECT status, category_id, nominee_name, work_title, image_url FROM nomination_submissions WHERE id = $1 FOR UPDATE`, id).Scan(&status, &cat, &name, &work, &image); err != nil {
			fail(w, r, err)
			return
		}
		next := map[string]string{"approve": "approved", "decline": "declined"}[decision]
		if status == "pending" {
			if _, err := tx.Exec(ctx, `UPDATE nomination_submissions SET status = $1 WHERE id = $2`, next, id); err != nil {
				fail(w, r, err)
				return
			}
			if next == "approved" {
				if _, err := tx.Exec(ctx, `INSERT INTO nominees (category_id, name, work_title, image_url, display_order)
					VALUES ($1, $2, $3, $4, (SELECT count(*) FROM nominees WHERE category_id = $1))`, cat, name, work, image); err != nil {
					fail(w, r, err)
					return
				}
				_, _ = tx.Exec(ctx, `UPDATE editions SET has_unpublished_changes = true WHERE id = (SELECT edition_id FROM categories WHERE id = $1)`, cat)
			}
		}
		if err := tx.Commit(ctx); err != nil {
			fail(w, r, err)
			return
		}
		a.audit(ctx, me, "nomination."+decision, id)
		a.respondRow(w, r, 200, submissionSQL+` WHERE s.id = $1`, id)
	})

	// ----- sponsors -----
	h("GET /api/v1/admin/editions/{e}/sponsors", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		// This vote page's sponsors first, then sponsors not linked to any vote page (they can be linked here).
		a.page(w, r, `SELECT `+sponsorCols+` FROM sponsors WHERE edition_id = $1 OR edition_id IS NULL
			ORDER BY (edition_id IS NULL), (tier = 'partner') DESC, display_order`, r.PathValue("e"))
	})
	h("POST /api/v1/admin/editions/{e}/sponsors", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		tier := str(body, "tier")
		if tier == "" {
			tier = "sponsor"
		}
		visible, ok := body["visible"].(bool)
		if !ok {
			visible = true
		}
		if str(body, "name") == "" || !contains([]string{"partner", "sponsor"}, tier) {
			writeError(w, 400, "invalid", "Give the sponsor a name.")
			return
		}
		if u := str(body, "website_url"); u != "" && !urlPattern.MatchString(u) {
			writeError(w, 400, "invalid_url", "Enter a full web address starting with https://.")
			return
		}
		e := r.PathValue("e")
		var id string
		err := a.db.QueryRow(r.Context(), `INSERT INTO sponsors (edition_id, name, logo_url, website_url, description, tier, visible, display_order)
			VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT count(*) FROM sponsors WHERE edition_id = $1)) RETURNING id`,
			e, str(body, "name"), nullable(str(body, "logo_url")), nullable(str(body, "website_url")), nullable(str(body, "description")), tier, visible).Scan(&id)
		if err != nil {
			fail(w, r, err)
			return
		}
		a.touch(r.Context(), `SELECT $1::uuid`, e)
		a.respondRow(w, r, 201, `SELECT `+sponsorCols+` FROM sponsors WHERE id = $1`, id)
	})
	h("PUT /api/v1/admin/editions/{e}/sponsors/order", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.reorder(w, r, "sponsors", "edition_id", r.PathValue("e"))
		a.touch(r.Context(), `SELECT $1::uuid`, r.PathValue("e"))
	})
	h("PATCH /api/v1/admin/sponsors/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		if u := str(body, "website_url"); u != "" && !urlPattern.MatchString(u) {
			writeError(w, 400, "invalid_url", "Enter a full web address starting with https://.")
			return
		}
		id := r.PathValue("id")
		if raw, ok := body["edition_id"]; ok {
			if s, _ := raw.(string); raw != nil && !uuidPattern.MatchString(s) {
				writeError(w, 400, "invalid", "Unknown vote page.")
				return
			}
			// Unlinking: remember the old page so its scrolling board refreshes.
			a.touch(r.Context(), `SELECT edition_id FROM sponsors WHERE id = $1`, id)
		}
		if !a.update(w, r, "sponsors", id, body, map[string]field{
			"name": {"name", "text"}, "logo_url": {"logo_url", "nulltext"}, "website_url": {"website_url", "nulltext"},
			"description": {"description", "nulltext"}, "tier": {"tier", "enum:partner|sponsor"}, "visible": {"visible", "bool"},
			"edition_id": {"edition_id", "nulltext"},
		}) {
			return
		}
		a.touch(r.Context(), `SELECT edition_id FROM sponsors WHERE id = $1`, id)
		a.respondRow(w, r, 200, `SELECT `+sponsorCols+` FROM sponsors WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/sponsors/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		id := r.PathValue("id")
		a.touch(r.Context(), `SELECT edition_id FROM sponsors WHERE id = $1`, id)
		_, _ = a.db.Exec(r.Context(), `DELETE FROM sponsors WHERE id = $1`, id)
		writeJSON(w, 204, nil)
	})

	// ----- posts (site-wide) -----
	// Posts belong to the website, not to a vote page. The /editions/{e}/posts paths are kept for older clients.
	listPosts := func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT `+postCols+` FROM posts ORDER BY pinned DESC, updated_at DESC`)
	}
	h("GET /api/v1/admin/posts", listPosts)
	h("GET /api/v1/admin/editions/{e}/posts", listPosts)
	createPost := func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		if str(body, "title") == "" {
			writeError(w, 400, "invalid", "Give the post a title.")
			return
		}
		slug, err := a.freeSlug(r.Context(), str(body, "slug"), str(body, "title"), "")
		if err != nil {
			fail(w, r, err)
			return
		}
		var id string
		err = a.db.QueryRow(r.Context(), `INSERT INTO posts (slug, title, author) VALUES ($1, $2, $3) RETURNING id`, slug, str(body, "title"), me.Name).Scan(&id)
		if err != nil {
			fail(w, r, err)
			return
		}
		delete(body, "slug")
		if !a.update(w, r, "posts", id, body, postFields) {
			_, _ = a.db.Exec(r.Context(), `DELETE FROM posts WHERE id = $1`, id)
			return
		}
		a.respondRow(w, r, 201, `SELECT `+postCols+` FROM posts WHERE id = $1`, id)
	}
	h("POST /api/v1/admin/posts", createPost)
	h("POST /api/v1/admin/editions/{e}/posts", createPost)
	h("GET /api/v1/admin/posts/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.respondRow(w, r, 200, `SELECT `+postCols+` FROM posts WHERE id = $1`, r.PathValue("id"))
	})
	h("PATCH /api/v1/admin/posts/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		id := r.PathValue("id")
		if _, ok := body["slug"]; ok {
			var title string
			_ = a.db.QueryRow(r.Context(), `SELECT title FROM posts WHERE id = $1`, id).Scan(&title)
			if t := str(body, "title"); t != "" {
				title = t
			}
			slug, err := a.freeSlug(r.Context(), str(body, "slug"), title, id)
			if err != nil {
				fail(w, r, err)
				return
			}
			body["slug"] = slug
		}
		if !a.update(w, r, "posts", id, body, postFields) {
			return
		}
		_, _ = a.db.Exec(r.Context(), `UPDATE posts SET updated_at = now() WHERE id = $1`, id)
		a.respondRow(w, r, 200, `SELECT `+postCols+` FROM posts WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/posts/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		_, _ = a.db.Exec(r.Context(), `DELETE FROM posts WHERE id = $1`, r.PathValue("id"))
		a.audit(r.Context(), me, "post.delete", r.PathValue("id"))
		writeJSON(w, 204, nil)
	})

	// ----- website links -----
	h("GET /api/v1/admin/site-profile", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.respondRow(w, r, 200, `SELECT instagram_url, facebook_url, tiktok_url, x_url, youtube_url, whatsapp_channel_url FROM site_profile WHERE id = $1`, 1)
	})
	h("PATCH /api/v1/admin/site-profile", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		cols := []string{"instagram_url", "facebook_url", "tiktok_url", "x_url", "youtube_url", "whatsapp_channel_url"}
		for _, c := range cols {
			raw, ok := body[c]
			if !ok {
				continue
			}
			s, _ := raw.(string)
			s = strings.TrimSpace(s)
			if s != "" && !urlPattern.MatchString(s) {
				writeError(w, 400, "invalid_url", "Enter a full web address starting with https://.")
				return
			}
			if _, err := a.db.Exec(r.Context(), `UPDATE site_profile SET `+c+` = $1 WHERE id = 1`, s); err != nil {
				fail(w, r, err)
				return
			}
		}
		a.audit(r.Context(), me, "site_profile.update", "")
		a.respondRow(w, r, 200, `SELECT instagram_url, facebook_url, tiktok_url, x_url, youtube_url, whatsapp_channel_url FROM site_profile WHERE id = $1`, 1)
	})

	// ----- administrators -----
	h("GET /api/v1/admin/admins", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT `+adminCols+` FROM admins ORDER BY (role = 'super_admin') DESC, created_at`)
	})
	h("POST /api/v1/admin/admins", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		if me.Role != "super_admin" {
			writeError(w, 403, "forbidden", "Only the Super Admin can add administrators.")
			return
		}
		body, _ := readJSON(r)
		name, email := str(body, "name"), strings.ToLower(str(body, "email"))
		if _, err := mail.ParseAddress(email); err != nil || name == "" {
			writeError(w, 400, "invalid", "Enter a name and a valid email address.")
			return
		}
		var id string
		err := a.db.QueryRow(r.Context(), `INSERT INTO admins (name, username, email, role, status) VALUES ($1, $2, $3, 'admin', 'invited') RETURNING id`,
			name, strings.Split(email, "@")[0], email).Scan(&id)
		if isUnique(err) {
			writeError(w, 409, "email_taken", "An administrator with that email already exists.")
			return
		}
		if err != nil {
			fail(w, r, err)
			return
		}
		if err := a.sendPasswordLink(r.Context(), id, email, name, true); err != nil {
			log.Printf("invite email: %v", err)
		}
		a.audit(r.Context(), me, "admin.invite", id)
		a.respondRow(w, r, 201, `SELECT `+adminCols+` FROM admins WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/admins/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		if me.Role != "super_admin" {
			writeError(w, 403, "forbidden", "Only the Super Admin can delete administrators.")
			return
		}
		var role string
		if err := a.db.QueryRow(r.Context(), `SELECT role FROM admins WHERE id = $1`, r.PathValue("id")).Scan(&role); err != nil {
			fail(w, r, err)
			return
		}
		if role == "super_admin" {
			writeError(w, 403, "protected", "The Super Admin cannot be deleted.")
			return
		}
		_, _ = a.db.Exec(r.Context(), `DELETE FROM sessions WHERE kind = 'admin' AND subject_id = $1`, r.PathValue("id"))
		_, _ = a.db.Exec(r.Context(), `DELETE FROM admins WHERE id = $1`, r.PathValue("id"))
		a.audit(r.Context(), me, "admin.delete", r.PathValue("id"))
		writeJSON(w, 204, nil)
	})
}

const submissionSQL = `SELECT s.id, s.category_id, c.name AS category, s.nominee_name, s.work_title, s.reason, s.image_url,
	s.submitted_by, s.submitted_at AS submitted_at_utc, s.status
	FROM nomination_submissions s JOIN categories c ON c.id = s.category_id`

var postFields = map[string]field{
	"title": {"title", "text"}, "slug": {"slug", "text"}, "excerpt": {"excerpt", "nulltext"}, "body": {"body", "plain"},
	"cover_image_url": {"cover_image_url", "nulltext"}, "post_type": {"post_type", "enum:news|journal|announcement"},
	"status": {"status", "enum:draft|scheduled|published"}, "visibility": {"visibility", "enum:public|hidden"},
	"pinned": {"pinned", "bool"}, "publish_at_utc": {"publish_at", "time"},
}

// freeSlug makes a unique post slug from the requested slug or the title.
func (a *App) freeSlug(ctx context.Context, slug, title, self string) (string, error) {
	base := slugify(slug)
	if base == "" {
		base = slugify(title)
	}
	if base == "" {
		base = "post"
	}
	candidate := base
	for i := 2; ; i++ {
		var taken bool
		if err := a.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM posts WHERE slug = $1 AND id::text <> $2)`, candidate, self).Scan(&taken); err != nil {
			return "", err
		}
		if !taken {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s-%d", base, i)
	}
}

// reorder sets display_order from {ids:[...]} for rows belonging to parent.
func (a *App) reorder(w http.ResponseWriter, r *http.Request, table, parentCol, parent string) {
	body, _ := readJSON(r)
	raw, _ := body["ids"].([]any)
	ids := make([]string, 0, len(raw))
	for _, v := range raw {
		if s, ok := v.(string); ok {
			ids = append(ids, s)
		}
	}
	_, err := a.db.Exec(r.Context(), fmt.Sprintf(`UPDATE %s t SET display_order = o.ord - 1
		FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord) WHERE t.id = o.id AND t.%s = $2`, table, parentCol), ids, parent)
	if err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, 204, nil)
}

// confirmPassword checks {"password"} in the body against the signed-in admin, for destructive actions.
func (a *App) confirmPassword(w http.ResponseWriter, r *http.Request, me adminUser) bool {
	if a.limited(w, r, "confirm-password", 10, 15*time.Minute) {
		return false
	}
	body, _ := readJSON(r)
	password, _ := body["password"].(string)
	var hash *string
	_ = a.db.QueryRow(r.Context(), `SELECT password_hash FROM admins WHERE id = $1`, me.ID).Scan(&hash)
	if !checkPassword(hash, password) {
		writeError(w, 400, "wrong_password", "That password is not correct.")
		return false
	}
	return true
}

// ----- sign in and passwords -----

func (a *App) adminLogin(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "login", 10, 15*time.Minute) {
		return
	}
	body, _ := readJSON(r)
	email := strings.ToLower(str(body, "email"))
	password, _ := body["password"].(string)
	var id string
	var hash *string
	err := a.db.QueryRow(r.Context(), `SELECT id, password_hash FROM admins WHERE email = $1 AND status = 'active'`, email).Scan(&id, &hash)
	if err != nil && err != pgx.ErrNoRows {
		fail(w, r, err)
		return
	}
	if !checkPassword(hash, password) {
		writeError(w, 401, "invalid_credentials", "That email and password do not match an administrator.")
		return
	}
	if err := a.startSession(r.Context(), w, "admin", id); err != nil {
		fail(w, r, err)
		return
	}
	a.audit(r.Context(), adminUser{ID: id}, "login", "")
	a.respondRow(w, r, 200, `SELECT `+adminCols+` FROM admins WHERE id = $1`, id)
}

func (a *App) passwordReset(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "reset", 5, 15*time.Minute) {
		return
	}
	body, _ := readJSON(r)
	email := strings.ToLower(str(body, "email"))
	var id, name string
	if err := a.db.QueryRow(r.Context(), `SELECT id, name FROM admins WHERE email = $1`, email).Scan(&id, &name); err == nil {
		if err := a.sendPasswordLink(r.Context(), id, email, name, false); err != nil {
			log.Printf("reset email: %v", err)
		}
	}
	// Same answer either way, so the form does not reveal which emails are admins.
	writeJSON(w, 200, map[string]string{"status": "sent"})
}

func (a *App) sendPasswordLink(ctx context.Context, adminID, email, name string, invite bool) error {
	token := randomToken()
	ttl := time.Hour
	if invite {
		ttl = 7 * 24 * time.Hour
	}
	if _, err := a.db.Exec(ctx, `INSERT INTO password_tokens (token_hash, admin_id, expires_at) VALUES ($1, $2, $3)`, tokenHash(token), adminID, time.Now().Add(ttl)); err != nil {
		return err
	}
	link := a.cfg.SiteURL + "/admin/reset-password?token=" + token
	if invite {
		return a.sendMail(email, "You have been added to the KEA admin console",
			fmt.Sprintf("Hello %s,\n\nYou have been added as an administrator of the Koboko Entertainment Awards website.\nChoose your password here (the link works for 7 days):\n\n%s\n", name, link))
	}
	return a.sendMail(email, "Reset your KEA admin password",
		fmt.Sprintf("Hello %s,\n\nUse this link to choose a new password. It works for one hour:\n\n%s\n\nIf you did not ask for this, ignore this email.\n", name, link))
}

func (a *App) passwordResetConfirm(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "reset-confirm", 10, 15*time.Minute) {
		return
	}
	body, _ := readJSON(r)
	token := str(body, "token")
	password, _ := body["new_password"].(string)
	if len(password) < 12 {
		writeError(w, 400, "weak_password", "Use at least 12 characters.")
		return
	}
	hash, err := hashPassword(password)
	if err != nil {
		fail(w, r, err)
		return
	}
	var adminID string
	err = a.db.QueryRow(r.Context(), `UPDATE password_tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING admin_id`, tokenHash(token)).Scan(&adminID)
	if err != nil {
		writeError(w, 400, "invalid_token", "This link has expired or was already used. Ask for a new one.")
		return
	}
	_, _ = a.db.Exec(r.Context(), `UPDATE admins SET password_hash = $1, status = 'active' WHERE id = $2`, hash, adminID)
	_, _ = a.db.Exec(r.Context(), `DELETE FROM sessions WHERE kind = 'admin' AND subject_id = $1`, adminID)
	writeJSON(w, 200, map[string]string{"status": "password_set"})
}
