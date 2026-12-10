package main

// The admin voter directory for one vote page, built on edition_voters (migration 008): one row per voter
// who voted on the page, kept by a trigger. Pages are fetched with a keyset cursor, never an offset, and
// filtering and search happen in the database, so the list stays fast with millions of voters.

import (
	"context"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type voterFilter struct {
	edition, status, email string
	flagged                bool
}

func parseVoterFilter(r *http.Request) voterFilter {
	f := voterFilter{edition: r.PathValue("e")}
	switch r.URL.Query().Get("filter") {
	case "active", "blocked":
		f.status = r.URL.Query().Get("filter")
	case "flagged":
		f.flagged = true
	}
	f.email = strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	return f
}

// where adds the filter to args and returns the SQL condition, numbering parameters after args.
func (f voterFilter) where(args *[]any) string {
	add := func(v any) string { *args = append(*args, v); return "$" + strconv.Itoa(len(*args)) }
	conds := []string{"ev.edition_id = " + add(f.edition)}
	if f.status != "" {
		conds = append(conds, "vr.status = "+add(f.status))
	}
	if f.flagged {
		conds = append(conds, "vr.flagged")
	}
	if f.email != "" {
		// Prefix match (uses voters_email_prefix); % and _ typed by the admin are literal.
		esc := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(f.email)
		conds = append(conds, "vr.email LIKE "+add(esc+"%"))
	}
	return strings.Join(conds, " AND ")
}

type voterCursor struct {
	Last time.Time `json:"t"`
	ID   string    `json:"id"`
}

func encodeCursor(c voterCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (*voterCursor, bool) {
	if s == "" {
		return nil, true
	}
	b, err := base64.RawURLEncoding.DecodeString(s)
	var c voterCursor
	if err != nil || json.Unmarshal(b, &c) != nil || !uuidPattern.MatchString(c.ID) {
		return nil, false
	}
	return &c, true
}

const voterRowSQL = `SELECT vr.id, vr.email, ev.votes, ev.first_vote_at, ev.last_vote_at, vr.status, vr.flagged
	FROM edition_voters ev JOIN voters vr ON vr.id = ev.voter_id`

type voterRow struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Votes     int       `json:"votes"`
	FirstVote time.Time `json:"first_vote_at_utc"`
	LastVote  time.Time `json:"last_vote_at_utc"`
	Status    string    `json:"status"`
	Flagged   bool      `json:"flagged"`
}

// voterPage returns up to limit voters after the cursor, newest activity first.
func (a *App) voterPage(ctx context.Context, f voterFilter, after *voterCursor, limit int) ([]voterRow, error) {
	args := []any{}
	where := f.where(&args)
	if after != nil {
		args = append(args, after.Last, after.ID)
		where += " AND (ev.last_vote_at, ev.voter_id) < ($" + strconv.Itoa(len(args)-1) + ", $" + strconv.Itoa(len(args)) + "::uuid)"
	}
	args = append(args, limit)
	rows, err := a.db.Query(ctx, voterRowSQL+` WHERE `+where+` ORDER BY ev.last_vote_at DESC, ev.voter_id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []voterRow{}
	for rows.Next() {
		var v voterRow
		if err := rows.Scan(&v.ID, &v.Email, &v.Votes, &v.FirstVote, &v.LastVote, &v.Status, &v.Flagged); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (a *App) listVoters(w http.ResponseWriter, r *http.Request, me adminUser) {
	limit := 100
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 && v <= 500 {
		limit = v
	}
	after, ok := decodeCursor(r.URL.Query().Get("cursor"))
	if !ok {
		writeError(w, 400, "invalid", "Invalid cursor.")
		return
	}
	f := parseVoterFilter(r)
	if !uuidPattern.MatchString(f.edition) {
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	items, err := a.voterPage(r.Context(), f, after, limit+1)
	if err != nil {
		fail(w, r, err)
		return
	}
	out := map[string]any{"items": items, "next_cursor": nil}
	if len(items) > limit {
		items = items[:limit]
		last := items[limit-1]
		out["items"], out["next_cursor"] = items, encodeCursor(voterCursor{Last: last.LastVote, ID: last.ID})
	}
	if after == nil { // the tab counts, on the first page only
		var all, active, flagged, blocked int
		if err := a.db.QueryRow(r.Context(), `SELECT count(*), count(*) FILTER (WHERE vr.status = 'active'),
			count(*) FILTER (WHERE vr.flagged), count(*) FILTER (WHERE vr.status = 'blocked')
			FROM edition_voters ev JOIN voters vr ON vr.id = ev.voter_id WHERE ev.edition_id = $1`, f.edition).Scan(&all, &active, &flagged, &blocked); err != nil {
			fail(w, r, err)
			return
		}
		out["counts"] = map[string]int{"all": all, "active": active, "flagged": flagged, "blocked": blocked}
	}
	writeJSON(w, 200, out)
}

// exportVoters streams the voter log as CSV in pages, so memory stays flat however many voters there are.
func (a *App) exportVoters(w http.ResponseWriter, r *http.Request, me adminUser) {
	f := parseVoterFilter(r)
	if !uuidPattern.MatchString(f.edition) {
		writeError(w, 404, "not_found", "Not found.")
		return
	}
	var slug string
	if err := a.db.QueryRow(r.Context(), `SELECT slug FROM editions WHERE id = $1`, f.edition).Scan(&slug); err != nil {
		fail(w, r, err)
		return
	}
	a.audit(r.Context(), me, "voters.export", f.edition)
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+slug+`-voter-log.csv"`)
	w.Header().Set("Cache-Control", "no-store")
	out := csv.NewWriter(w)
	_ = out.Write([]string{"email", "votes", "first_vote_utc", "last_vote_utc", "status", "flagged"})
	var after *voterCursor
	for {
		rows, err := a.voterPage(r.Context(), f, after, 5000)
		if err != nil {
			return // headers are sent; the truncated file shows the failure
		}
		for _, v := range rows {
			// A leading = + - @ would run as a formula in a spreadsheet; prefix it.
			email := v.Email
			if strings.ContainsAny(email[:1], "=+-@") {
				email = "'" + email
			}
			_ = out.Write([]string{email, strconv.Itoa(v.Votes), v.FirstVote.UTC().Format(time.RFC3339), v.LastVote.UTC().Format(time.RFC3339), v.Status, strconv.FormatBool(v.Flagged)})
		}
		out.Flush()
		if len(rows) < 5000 || r.Context().Err() != nil {
			return
		}
		last := rows[len(rows)-1]
		after = &voterCursor{Last: last.LastVote, ID: last.ID}
	}
}
