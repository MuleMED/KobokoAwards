package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// The vote page open now, else the newest one.
const defaultEditionSQL = `(SELECT id FROM editions ORDER BY (edition_state(voting_state, voting_opens_at_utc, voting_closes_at_utc) = 'open') DESC, created_at DESC LIMIT 1)`

// tallySQL returns live counts for edition $1 as {edition_id, frozen, ..., items}. It reads the
// vote_counts table (kept by a trigger on votes, migration 008), never the votes themselves.
const tallySQL = `SELECT json_build_object(
	'edition_id', e.id,
	'frozen', edition_state(e.voting_state, e.voting_opens_at_utc, e.voting_closes_at_utc) = 'closed',
	'results_published', false,
	'generated_at_utc', now(),
	'items', coalesce((SELECT json_agg(t ORDER BY t.cat_order, t.nom_order) FROM (
		SELECT c.id AS category_id, c.name AS category, n.id AS nominee_id, nominee_label(n.name, n.work_title) AS nominee,
			n.withdrawn, k.votes::int AS votes,
			CASE WHEN sum(k.votes) OVER (PARTITION BY c.id) > 0
				THEN round(k.votes * 100.0 / sum(k.votes) OVER (PARTITION BY c.id), 2) ELSE 0 END::float8 AS percentage,
			c.display_order AS cat_order, n.display_order AS nom_order
		FROM categories c JOIN nominees n ON n.category_id = c.id
		CROSS JOIN LATERAL (SELECT coalesce(sum(votes), 0) AS votes FROM vote_counts WHERE nominee_id = n.id) k
		WHERE c.edition_id = e.id /*nominees*/) t), '[]'::json))
FROM editions e WHERE e.id = $1`

// publicTallySQL leaves out withdrawn nominees; the admin results (tallySQL) show them, marked.
var publicTallySQL = strings.Replace(tallySQL, "/*nominees*/", "AND NOT n.withdrawn", 1)

func (a *App) publicRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/public/editions", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT id, name, year, slug, row_number() OVER (ORDER BY created_at)::int AS edition_number,
			CASE WHEN id = `+defaultEditionSQL+` THEN 'active' ELSE 'archived' END AS status
			FROM editions ORDER BY created_at DESC`)
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/categories", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT id, name, description, display_order, nominee_kind FROM categories WHERE edition_id = $1 ORDER BY display_order, name`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/nominees", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, publicNomineesSQL+` WHERE c.edition_id = $1 ORDER BY c.display_order, n.display_order`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/sponsors", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT id, name, logo_url, description, website_url, display_order,
			CASE tier WHEN 'partner' THEN 'Partner' ELSE 'Sponsor' END AS level
			FROM sponsors WHERE edition_id = $1 AND visible ORDER BY (tier = 'partner') DESC, display_order`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/journal", func(w http.ResponseWriter, r *http.Request) {
		// Posts are site-wide; scheduled posts appear once their time has passed.
		a.page(w, r, `SELECT slug, title, excerpt, author AS byline, post_type, cover_image_url,
			CASE post_type WHEN 'news' THEN 'News' WHEN 'journal' THEN 'Journal' ELSE 'Announcement' END AS category,
			json_build_object('text', body) AS body, coalesce(publish_at, updated_at) AS published_at, NULL AS meta_title, NULL AS meta_description
			FROM posts WHERE visibility = 'public' AND (status = 'published' OR (status = 'scheduled' AND publish_at <= now()))
			AND $1::text IS NOT NULL
			ORDER BY pinned DESC, coalesce(publish_at, updated_at) DESC`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/faqs", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT question, answer, display_order FROM faqs WHERE edition_id = $1 ORDER BY display_order`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/content", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT edition_id, content_key, title, body FROM site_content WHERE edition_id = $1 ORDER BY content_key`, r.PathValue("e"))
	})
	mux.HandleFunc("GET /api/v1/public/content", func(w http.ResponseWriter, r *http.Request) {
		// Site-wide blocks plus the website links as the "public.profile" record.
		a.page(w, r, `SELECT * FROM (
			SELECT edition_id, content_key, title, body FROM site_content WHERE edition_id IS NULL AND content_key <> 'public.profile'
				AND NOT (content_key = 'public.gallery' AND EXISTS (SELECT 1 FROM gallery_items))
			UNION ALL
			SELECT NULL::uuid, 'public.gallery', 'Gallery', jsonb_build_object(
				'intro', 'Moments from the stage, the crowd and the people behind Koboko''s music, film, comedy, fashion and dance.',
				'items', (SELECT jsonb_agg(jsonb_build_object('title', title, 'description', description, 'image_url', image_url, 'alt_text', coalesce(alt_text, title)) ORDER BY display_order, created_at) FROM gallery_items))
			WHERE EXISTS (SELECT 1 FROM gallery_items)
			UNION ALL
			SELECT NULL::uuid, 'public.profile', 'Website profile', to_jsonb(p) - 'id' FROM site_profile p
		) x ORDER BY content_key`)
	})
	mux.HandleFunc("GET /api/v1/public/editions/{e}/winners", func(w http.ResponseWriter, r *http.Request) {
		out, err := a.one(r.Context(), `SELECT CASE WHEN NOT e.winners_published THEN json_build_object('published', false, 'items', '[]'::json)
			ELSE json_build_object('published', true, 'published_at_utc', e.winners_published_at, 'items', coalesce((
				SELECT json_agg(json_build_object('category_id', w.category_id, 'category', w.category, 'nominee_id', w.nominee_id, 'nominee', w.nominee, 'confirmed_at_utc', e.winners_published_at) ORDER BY w.cat_order)
				FROM (SELECT DISTINCT ON (c.id) c.id AS category_id, c.name AS category, n.id AS nominee_id, nominee_label(n.name, n.work_title) AS nominee, c.display_order AS cat_order
					FROM categories c JOIN nominees n ON n.category_id = c.id AND NOT n.withdrawn
					CROSS JOIN LATERAL (SELECT coalesce(sum(votes), 0) AS votes FROM vote_counts WHERE nominee_id = n.id) k
					WHERE c.edition_id = e.id ORDER BY c.id, k.votes DESC, n.display_order) w), '[]'::json)) END
			FROM editions e WHERE e.id = $1`, r.PathValue("e"))
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	})

	// Voting
	mux.HandleFunc("GET /api/v1/public/vote-pages", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT slug, name, year, edition_state(voting_state, voting_opens_at_utc, voting_closes_at_utc) AS state, description, logo_url FROM editions ORDER BY created_at DESC`)
	})
	mux.HandleFunc("GET /api/v1/public/voting/status", a.votingStatus)
	mux.HandleFunc("GET /api/v1/public/voting/categories", func(w http.ResponseWriter, r *http.Request) {
		id, err := a.editionFor(r.Context(), r.URL.Query().Get("vote_page"))
		if err == pgx.ErrNoRows {
			writeJSON(w, 200, map[string]any{"items": []any{}})
			return
		} else if err != nil {
			fail(w, r, err)
			return
		}
		a.page(w, r, `SELECT id, name, description, display_order, nominee_kind FROM categories WHERE edition_id = $1 ORDER BY display_order, name`, id)
	})
	mux.HandleFunc("GET /api/v1/public/voting/nominees", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, publicNomineesSQL+` WHERE n.category_id = $1 ORDER BY n.display_order`, r.URL.Query().Get("category_id"))
	})
	mux.HandleFunc("GET /api/v1/editions/{e}/public/tallies", func(w http.ResponseWriter, r *http.Request) {
		out, err := a.publicTally(r.Context(), r.PathValue("e"))
		if err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 200, json.RawMessage(out))
	})
	mux.HandleFunc("GET /api/v1/editions/{e}/public/tallies/stream", a.tallyStream)

	// Forms
	// Every visible sponsor, whether or not it is on a vote page's scrolling board.
	mux.HandleFunc("GET /api/v1/public/sponsors", func(w http.ResponseWriter, r *http.Request) {
		a.page(w, r, `SELECT id, name, logo_url, description, website_url, display_order,
			CASE tier WHEN 'partner' THEN 'Partner' ELSE 'Sponsor' END AS level
			FROM sponsors WHERE visible ORDER BY (tier = 'partner') DESC, display_order, name`)
	})
	mux.HandleFunc("GET /api/v1/auth/public/csrf", a.csrfToken)
	mux.HandleFunc("POST /api/v1/membership-requests", a.membershipRequest)
	mux.HandleFunc("POST /api/v1/public/nominations", a.publicNomination)
}

const publicNomineesSQL = `SELECT n.id, n.category_id, n.name, n.work_title, n.bio, n.links,
	CASE WHEN coalesce(n.image_url, '') <> '' THEN json_build_array(json_build_object('url', n.image_url, 'alt_text', n.name, 'display_order', 0)) ELSE '[]'::json END AS images
	FROM nominees n JOIN categories c ON c.id = n.category_id AND NOT n.withdrawn`

// editionFor resolves ?vote_page=slug, or the default vote page when slug is empty.
func (a *App) editionFor(ctx context.Context, slug string) (string, error) {
	// The default lookup is a scalar subquery: with no vote pages it returns one NULL row, not none.
	var id *string
	var err error
	if slug != "" {
		err = a.db.QueryRow(ctx, `SELECT id FROM editions WHERE slug = $1`, slug).Scan(&id)
	} else {
		err = a.db.QueryRow(ctx, `SELECT `+defaultEditionSQL).Scan(&id)
	}
	if err == nil && (id == nil || *id == "") {
		return "", pgx.ErrNoRows
	}
	if err != nil {
		return "", err
	}
	return *id, nil
}

func (a *App) googleAvailable() bool {
	return (a.cfg.GoogleClientID != "" && a.cfg.GoogleClientSecret != "") || a.cfg.DevVoterLogin
}

func (a *App) votingStatus(w http.ResponseWriter, r *http.Request) {
	id, err := a.editionFor(r.Context(), r.URL.Query().Get("vote_page"))
	if err == pgx.ErrNoRows {
		writeJSON(w, 200, map[string]any{"available": false, "state": "unavailable", "timezone": "Africa/Kampala"})
		return
	} else if err != nil {
		fail(w, r, err)
		return
	}
	out, err := a.one(r.Context(), `SELECT json_build_object(
		'available', true, 'google_sign_in_available', $2::bool, 'edition_id', id, 'name', name, 'year', year,
		'description', description, 'logo_url', logo_url, 'state', edition_state(voting_state, voting_opens_at_utc, voting_closes_at_utc),
		'timezone', 'Africa/Kampala', 'server_time_utc', now(),
		'voting_opens_at_utc', voting_opens_at_utc, 'voting_closes_at_utc', voting_closes_at_utc,
		'voting_opens_at_eat', to_char(voting_opens_at_utc AT TIME ZONE 'Africa/Kampala', 'YYYY-MM-DD"T"HH24:MI:SS"+03:00"'),
		'voting_closes_at_eat', to_char(voting_closes_at_utc AT TIME ZONE 'Africa/Kampala', 'YYYY-MM-DD"T"HH24:MI:SS"+03:00"'),
		'show_public_results', show_public_results, 'show_vote_page_when_closed', true,
		'cover_url', cover_url, 'theme', json_build_object('text_color', theme_text_color, 'bg_color', theme_bg_color, 'template', theme_template, 'background', theme_background),
		'event', json_build_object('title', event_title, 'at_utc', event_at_utc, 'venue', event_venue, 'watch_url', watch_url))
		FROM editions WHERE id = $1`, id, a.googleAvailable())
	if err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, 200, json.RawMessage(out))
}

// publicTally hides counts when the vote page does not show public results.
func (a *App) publicTally(ctx context.Context, edition string) (json.RawMessage, error) {
	var show bool
	if err := a.db.QueryRow(ctx, `SELECT show_public_results FROM editions WHERE id = $1`, edition).Scan(&show); err != nil {
		return nil, err
	}
	if !show {
		return a.one(ctx, `SELECT json_build_object('edition_id', id, 'frozen', edition_state(voting_state, voting_opens_at_utc, voting_closes_at_utc) = 'closed', 'results_published', false, 'items', '[]'::json) FROM editions WHERE id = $1`, edition)
	}
	return a.one(ctx, publicTallySQL, edition)
}

// tallyStream sends the tallies every 5 seconds as server-sent events.
func (a *App) tallyStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, 500, "no_stream", "Streaming is not supported.")
		return
	}
	edition := r.PathValue("e")
	if _, err := a.publicTally(r.Context(), edition); err != nil {
		fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	deadline := time.After(30 * time.Minute) // clients reconnect
	for {
		out, err := a.publicTally(r.Context(), edition)
		if err != nil {
			return
		}
		fmt.Fprintf(w, "event: tallies\ndata: %s\n\n", out)
		flusher.Flush()
		select {
		case <-r.Context().Done():
			return
		case <-deadline:
			return
		case <-ticker.C:
		}
	}
}

func (a *App) membershipRequest(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "membership", 5, time.Hour) {
		return
	}
	body, err := readJSON(r)
	if err != nil {
		writeError(w, 400, "invalid", "The request could not be read.")
		return
	}
	name, email := str(body, "name"), strings.ToLower(str(body, "email"))
	if name == "" || len(name) > 200 {
		writeError(w, 400, "invalid", "Enter your name.")
		return
	}
	if _, err := mail.ParseAddress(email); err != nil {
		writeError(w, 400, "invalid", "Enter a valid email address.")
		return
	}
	links, _ := json.Marshal(body["social_links"])
	if string(links) == "null" {
		links = []byte("[]")
	}
	if _, err := a.db.Exec(r.Context(), `INSERT INTO membership_requests (name, email, phone, category, bio, social_links) VALUES ($1, $2, $3, $4, $5, $6)`,
		name, email, nullable(str(body, "phone")), nullable(str(body, "category")), nullable(str(body, "bio")), links); err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, 201, map[string]string{"status": "received", "message": "Thank you. KEA will be in touch."})
}

// publicNomination lets anyone suggest a nominee while nominations are open; staff review it in the admin.
func (a *App) publicNomination(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "nominate", 10, time.Hour) {
		return
	}
	body, err := readJSON(r)
	if err != nil {
		writeError(w, 400, "invalid", "The request could not be read.")
		return
	}
	email := strings.ToLower(str(body, "submitted_by"))
	if _, err := mail.ParseAddress(email); err != nil {
		writeError(w, 400, "invalid", "Enter a valid email address.")
		return
	}
	if str(body, "nominee_name") == "" {
		writeError(w, 400, "invalid", "Enter the nominee's name.")
		return
	}
	var open bool
	if err := a.db.QueryRow(r.Context(), `SELECT e.nominations_open FROM categories c JOIN editions e ON e.id = c.edition_id WHERE c.id = $1`, str(body, "category_id")).Scan(&open); err != nil {
		fail(w, r, err)
		return
	}
	if !open {
		writeError(w, 409, "nominations_closed", "Nominations are not open for this vote page.")
		return
	}
	if _, err := a.db.Exec(r.Context(), `INSERT INTO nomination_submissions (category_id, nominee_name, work_title, reason, submitted_by) VALUES ($1, $2, $3, $4, $5)`,
		str(body, "category_id"), str(body, "nominee_name"), nullable(str(body, "work_title")), nullable(str(body, "reason")), email); err != nil {
		fail(w, r, err)
		return
	}
	writeJSON(w, 201, map[string]string{"status": "received"})
}
