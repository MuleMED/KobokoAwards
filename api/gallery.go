package main

import (
	"net/http"
)

const galleryCols = `id, image_url, title, description, alt_text, display_order, created_at AS created_at_utc`

// Photos on the website's Gallery page. Site-wide, not tied to a vote page.
func (a *App) galleryRoutes(mux *http.ServeMux) {
	h := func(pattern string, fn func(http.ResponseWriter, *http.Request, adminUser)) {
		mux.HandleFunc(pattern, a.withAdmin(fn))
	}
	h("GET /api/v1/admin/gallery", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		a.page(w, r, `SELECT `+galleryCols+` FROM gallery_items ORDER BY display_order, created_at`)
	})
	h("POST /api/v1/admin/gallery", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, err := readJSON(r)
		if err != nil {
			writeError(w, 400, "invalid", "The request could not be read.")
			return
		}
		if str(body, "image_url") == "" {
			writeError(w, 400, "invalid", "Upload a photo first.")
			return
		}
		var id string
		err = a.db.QueryRow(r.Context(), `INSERT INTO gallery_items (image_url, title, description, alt_text, display_order)
			VALUES ($1, $2, $3, $4, (SELECT count(*) FROM gallery_items)) RETURNING id`,
			str(body, "image_url"), str(body, "title"), nullable(str(body, "description")), nullable(str(body, "alt_text"))).Scan(&id)
		if err != nil {
			fail(w, r, err)
			return
		}
		a.audit(r.Context(), me, "gallery.add", id)
		a.respondRow(w, r, 201, `SELECT `+galleryCols+` FROM gallery_items WHERE id = $1`, id)
	})
	h("PUT /api/v1/admin/gallery/order", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		raw, _ := body["ids"].([]any)
		ids := make([]string, 0, len(raw))
		for _, v := range raw {
			if s, ok := v.(string); ok {
				ids = append(ids, s)
			}
		}
		if _, err := a.db.Exec(r.Context(), `UPDATE gallery_items t SET display_order = o.ord - 1
			FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord) WHERE t.id = o.id`, ids); err != nil {
			fail(w, r, err)
			return
		}
		writeJSON(w, 204, nil)
	})
	h("PATCH /api/v1/admin/gallery/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		body, _ := readJSON(r)
		id := r.PathValue("id")
		if !a.update(w, r, "gallery_items", id, body, map[string]field{
			"image_url": {"image_url", "text"}, "title": {"title", "plain"},
			"description": {"description", "nulltext"}, "alt_text": {"alt_text", "nulltext"},
		}) {
			return
		}
		a.respondRow(w, r, 200, `SELECT `+galleryCols+` FROM gallery_items WHERE id = $1`, id)
	})
	h("DELETE /api/v1/admin/gallery/{id}", func(w http.ResponseWriter, r *http.Request, me adminUser) {
		_, _ = a.db.Exec(r.Context(), `DELETE FROM gallery_items WHERE id = $1`, r.PathValue("id"))
		a.audit(r.Context(), me, "gallery.delete", r.PathValue("id"))
		writeJSON(w, 204, nil)
	})
}
