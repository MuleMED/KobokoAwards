package main

// Integration tests: the real routes against a real PostgreSQL test database.
//   createdb kea_test   (once)
//   go test ./...       (TEST_DATABASE_URL overrides the default below)
// The test database is emptied at the start of each test. Never point it at real data.

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"math"
	"math/rand"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	testAdminEmail    = "test.admin@example.invalid"
	testAdminPassword = "correct-horse-battery-staple"
)

func newTestApp(t *testing.T) (*App, *httptest.Server) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/kea_test?sslmode=disable"
	}
	ctx := context.Background()
	poolCfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	poolCfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	db, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil || db.Ping(ctx) != nil {
		t.Skipf("test database not reachable at %s (createdb kea_test)", url)
	}
	t.Cleanup(db.Close)
	if err := migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `TRUNCATE admins, voters, sessions, oauth_states, password_tokens, editions, uploads, gallery_items, audit_log RESTART IDENTITY CASCADE`); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	cfg := Config{SiteURL: "http://localhost:3100", APIPublicURL: "http://localhost:3100/api/v1", UploadDir: dir, FilesBaseURL: "/api/v1/files", MailFrom: "KEA <test@localhost>"}
	if err := os.MkdirAll(filepath.Join(dir, processingDir), 0o755); err != nil {
		t.Fatal(err)
	}
	app := &App{cfg: cfg, db: db, limiter: newRateLimiter(), images: newImagePipeline()}
	t.Setenv("KEA_SUPERADMIN_EMAIL", testAdminEmail)
	t.Setenv("KEA_SUPERADMIN_PASSWORD", testAdminPassword)
	if err := app.bootstrapSuperAdmin(ctx); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(app.routes())
	t.Cleanup(srv.Close)
	return app, srv
}

// client is a browser-like client: a cookie jar plus the CSRF header on every write.
type client struct {
	t    *testing.T
	base string
	http *http.Client
	csrf string
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL + "/api/v1", http: &http.Client{Jar: jar}}
	var body struct {
		CSRFToken string `json:"csrf_token"`
	}
	c.do("GET", "/auth/admin/csrf", nil, "", &body)
	c.csrf = body.CSRFToken
	if c.csrf == "" {
		t.Fatal("no CSRF token")
	}
	return c
}

func (c *client) do(method, path string, body io.Reader, contentType string, out any) *http.Response {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.base+path, body)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	data, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if out != nil && len(data) > 0 {
		if err := json.Unmarshal(data, out); err != nil {
			c.t.Fatalf("%s %s: %v: %s", method, path, err, data)
		}
	}
	res.Body = io.NopCloser(bytes.NewReader(data))
	return res
}

func (c *client) json(method, path string, in, out any) int {
	c.t.Helper()
	var body io.Reader
	if in != nil {
		b, _ := json.Marshal(in)
		body = bytes.NewReader(b)
	}
	return c.do(method, path, body, "application/json", out).StatusCode
}

func (c *client) login(t *testing.T) {
	t.Helper()
	if code := c.json("POST", "/auth/admin/login", map[string]string{"email": testAdminEmail, "password": testAdminPassword}, nil); code != 200 {
		t.Fatalf("login: %d", code)
	}
}

func TestAdminLogin(t *testing.T) {
	app, srv := newTestApp(t)
	c := newClient(t, srv)

	if code := c.json("GET", "/auth/admin/me", nil, nil); code != 401 {
		t.Fatalf("me before login: got %d, want 401", code)
	}
	if code := c.json("GET", "/admin/editions", nil, nil); code != 401 {
		t.Fatalf("protected route before login: got %d, want 401", code)
	}
	if code := c.json("POST", "/auth/admin/login", map[string]string{"email": testAdminEmail, "password": "wrong-password-123"}, nil); code != 401 {
		t.Fatalf("wrong password: got %d, want 401", code)
	}
	// A write without the CSRF header is refused even with a valid password.
	noCSRF := &client{t: t, base: c.base, http: c.http}
	if code := noCSRF.json("POST", "/auth/admin/login", map[string]string{"email": testAdminEmail, "password": testAdminPassword}, nil); code != 403 {
		t.Fatalf("login without CSRF header: got %d, want 403", code)
	}

	var login map[string]any
	res := c.do("POST", "/auth/admin/login", strings.NewReader(fmt.Sprintf(`{"email":%q,"password":%q}`, testAdminEmail, testAdminPassword)), "application/json", &login)
	if res.StatusCode != 200 {
		t.Fatalf("login: got %d", res.StatusCode)
	}
	var session *http.Cookie
	for _, ck := range res.Cookies() {
		if ck.Name == adminCookie {
			session = ck
		}
	}
	if session == nil || session.Value == "" || !session.HttpOnly || session.SameSite != http.SameSiteLaxMode {
		t.Fatalf("session cookie missing or not HttpOnly/SameSite=Lax: %+v", session)
	}
	// Only a hash of the session token is stored, never the token itself.
	sum := sha256.Sum256([]byte(session.Value))
	var stored int
	_ = app.db.QueryRow(context.Background(), `SELECT count(*) FROM sessions WHERE kind = 'admin' AND token_hash = $1`, sum[:]).Scan(&stored)
	var plain int
	_ = app.db.QueryRow(context.Background(), `SELECT count(*) FROM sessions WHERE token_hash = $1`, []byte(session.Value)).Scan(&plain)
	if stored != 1 || plain != 0 {
		t.Fatalf("session storage: hashed rows %d (want 1), plain rows %d (want 0)", stored, plain)
	}

	var me struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if code := c.json("GET", "/auth/admin/me", nil, &me); code != 200 || me.Email != testAdminEmail || me.Role != "super_admin" {
		t.Fatalf("me after login: %d %+v", code, me)
	}
	for _, path := range []string{"/admin/editions", "/admin/admins", "/admin/gallery", "/admin/site-profile"} {
		if code := c.json("GET", path, nil, nil); code != 200 {
			t.Fatalf("protected %s: got %d, want 200", path, code)
		}
	}
	if code := c.json("POST", "/auth/admin/logout", nil, nil); code != 204 && code != 200 {
		t.Fatalf("logout: %d", code)
	}
	if code := c.json("GET", "/admin/editions", nil, nil); code != 401 {
		t.Fatalf("protected route after logout: got %d, want 401", code)
	}
	t.Logf("login OK: session cookie HttpOnly, SameSite=Lax, stored hashed; 4 protected routes 200; 401 before login and after logout")
}

func TestEventDefaultsTo31December(t *testing.T) {
	_, srv := newTestApp(t)
	c := newClient(t, srv)
	// With no vote pages yet, the public status says so instead of failing.
	var empty struct {
		Available bool `json:"available"`
	}
	if code := c.json("GET", "/public/voting/status", nil, &empty); code != 200 || empty.Available {
		t.Fatalf("status with no vote pages: %d available=%v, want 200 false", code, empty.Available)
	}
	c.login(t)
	var ed struct {
		ID         string `json:"id"`
		Slug       string `json:"slug"`
		EventAtUTC string `json:"event_at_utc"`
	}
	if code := c.json("POST", "/admin/editions", map[string]any{"name": "KEA Awards 2026", "year": 2026}, &ed); code != 201 {
		t.Fatalf("create edition: %d", code)
	}
	want := time.Date(2026, 12, 31, 19, 0, 0, 0, time.FixedZone("EAT", 3*3600))
	got, err := time.Parse(time.RFC3339, ed.EventAtUTC)
	if err != nil || !got.Equal(want) {
		t.Fatalf("event_at_utc = %q, want %s", ed.EventAtUTC, want.Format(time.RFC3339))
	}
	var status struct {
		Event struct {
			AtUTC string `json:"at_utc"`
		} `json:"event"`
	}
	c.json("GET", "/public/voting/status?vote_page="+ed.Slug, nil, &status)
	if pub, _ := time.Parse(time.RFC3339, status.Event.AtUTC); !pub.Equal(want) {
		t.Fatalf("public event date = %q, want %s", status.Event.AtUTC, want.Format(time.RFC3339))
	}
	t.Logf("event date: %s (31 December 2026, 19:00 EAT), also in the public status", ed.EventAtUTC)
}

// ---------- image upload ----------

// photoJPEG makes a camera-like 4000x3000 JPEG (quality 95) whose EXIF says "rotate 90° clockwise"
// (orientation 6) and carries a camera make and GPS position. Its top-left 400x400 block is pure red.
func photoJPEG(t *testing.T) []byte {
	const w, h = 4000, 3000
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	rng := rand.New(rand.NewSource(1))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			n := rng.Intn(24)
			r := 90 + 60*math.Sin(float64(x)/170) + float64(y)/40 + float64(n)
			g := 110 + 50*math.Cos(float64(y)/130) + float64(n)
			b := 140 + 40*math.Sin(float64(x+y)/260) + float64(n)
			if x < 400 && y < 400 {
				r, g, b = 255, 0, 0
			}
			img.Set(x, y, color.RGBA{clamp(r), clamp(g), clamp(b), 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	app1 := exifSegment()
	return append(append(append([]byte{}, raw[:2]...), app1...), raw[2:]...)
}

func clamp(v float64) uint8 { return uint8(math.Max(0, math.Min(255, v))) }

// exifSegment builds an APP1 Exif segment: Make, Orientation=6 and a GPS latitude.
func exifSegment() []byte {
	le := binary.LittleEndian
	t := make([]byte, 120)
	copy(t, "II")
	le.PutUint16(t[2:], 42)
	le.PutUint32(t[4:], 8)
	le.PutUint16(t[8:], 3) // IFD0: 3 entries
	entry := func(at int, tag, typ uint16, count, value uint32) {
		le.PutUint16(t[at:], tag)
		le.PutUint16(t[at+2:], typ)
		le.PutUint32(t[at+4:], count)
		le.PutUint32(t[at+8:], value)
	}
	entry(10, 0x010F, 2, 16, 50) // Make -> offset 50
	entry(22, 0x0112, 3, 1, 6)   // Orientation = 6
	entry(34, 0x8825, 4, 1, 66)  // GPS IFD -> offset 66
	copy(t[50:], "KEA-TEST-CAMERA\x00")
	le.PutUint16(t[66:], 2)
	le.PutUint16(t[68:], 0x0001) // GPSLatitudeRef "N"
	le.PutUint16(t[70:], 2)
	le.PutUint32(t[72:], 2)
	copy(t[76:], "N\x00")
	le.PutUint16(t[80:], 0x0002) // GPSLatitude, 3 rationals at 96
	le.PutUint16(t[82:], 5)
	le.PutUint32(t[84:], 3)
	le.PutUint32(t[88:], 96)
	for i, v := range []uint32{3, 1, 30, 1, 0, 1} {
		le.PutUint32(t[96+4*i:], v)
	}
	payload := append([]byte("Exif\x00\x00"), t...)
	seg := []byte{0xFF, 0xE1, byte((len(payload) + 2) >> 8), byte(len(payload) + 2)}
	return append(seg, payload...)
}

func (c *client) upload(t *testing.T, name string, data []byte) (int, map[string]string, time.Duration) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("file", name)
	_, _ = fw.Write(data)
	_ = mw.Close()
	raw := map[string]any{}
	started := time.Now()
	res := c.do("POST", "/admin/uploads", &body, mw.FormDataContentType(), &raw)
	took := time.Since(started)
	out := map[string]string{}
	for k, v := range raw {
		if s, ok := v.(string); ok {
			out[k] = s
		}
	}
	return res.StatusCode, out, took
}

func (c *client) fetch(t *testing.T, url string) ([]byte, string) {
	t.Helper()
	res, err := c.http.Get(strings.TrimSuffix(c.base, "/api/v1") + url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	if res.StatusCode != 200 {
		t.Fatalf("GET %s: %d %s", url, res.StatusCode, data)
	}
	return data, res.Header.Get("Content-Type")
}

func TestUploadIsOptimisedInTheBackground(t *testing.T) {
	app, srv := newTestApp(t)
	c := newClient(t, srv)
	c.login(t)
	original := photoJPEG(t)
	if len(original) < 2<<20 || jpegOrientation(original) != 6 {
		t.Fatalf("test photo: %d bytes, orientation %d", len(original), jpegOrientation(original))
	}

	code, res, took := c.upload(t, "camera.jpg", original)
	if code != 201 || res["status"] != "processing" || !strings.HasSuffix(res["url"], ".jpg") || !strings.HasSuffix(res["thumbnail_url"], "_thumb.jpg") {
		t.Fatalf("upload: %d %v", code, res)
	}
	if took > 500*time.Millisecond {
		t.Fatalf("upload took %v; it must answer before optimising (under 500ms)", took)
	}

	// The URL handed out at once serves the optimised file (the request waits for it if needed).
	started := time.Now()
	served, contentType := c.fetch(t, res["url"])
	waited := time.Since(started)
	img, format, err := image.Decode(bytes.NewReader(served))
	if err != nil || format != "jpeg" || contentType != "image/jpeg" {
		t.Fatalf("served image: %v %s %s", err, format, contentType)
	}
	// Turned upright from EXIF orientation 6: 4000x3000 landscape becomes 1200x1600 portrait,
	// and the red block moves from the top-left to the top-right.
	if b := img.Bounds(); b.Dx() != 1200 || b.Dy() != 1600 {
		t.Fatalf("served size %dx%d, want 1200x1600 (longest side 1600, aspect kept, rotated upright)", b.Dx(), b.Dy())
	}
	isRed := func(c color.Color) bool { r, g, b, _ := c.RGBA(); return r > 0xd000 && g < 0x3000 && b < 0x3000 }
	if !isRed(img.At(1200-40, 40)) || isRed(img.At(40, 40)) {
		t.Fatalf("orientation not applied: top-right %v, top-left %v", img.At(1160, 40), img.At(40, 40))
	}
	// Metadata gone: no EXIF segment, no camera make, no GPS.
	if jpegOrientation(served) != 1 || bytes.Contains(served, []byte("Exif")) || bytes.Contains(served, []byte("KEA-TEST-CAMERA")) || bytes.Contains(served, []byte{0xFF, 0xE1}) {
		t.Fatal("served image still carries EXIF metadata")
	}
	if len(served) > 250<<10 {
		t.Fatalf("served image is %d KB, want at most 250 KB", len(served)>>10)
	}

	thumb, _ := c.fetch(t, res["thumbnail_url"])
	tcfg, _, err := image.DecodeConfig(bytes.NewReader(thumb))
	if err != nil || tcfg.Width != 300 || tcfg.Height != 400 {
		t.Fatalf("thumbnail %dx%d (%v), want 300x400", tcfg.Width, tcfg.Height, err)
	}

	// The upload record was updated by the worker.
	var status string
	var bytesOut, width, height, origBytes, thumbBytes int
	name := filepath.Base(res["url"])
	err = app.db.QueryRow(context.Background(), `SELECT status, bytes, width, height, original_bytes, thumb_bytes FROM uploads WHERE name = $1`, name).
		Scan(&status, &bytesOut, &width, &height, &origBytes, &thumbBytes)
	if err != nil || status != "ready" || bytesOut != len(served) || width != 1200 || height != 1600 || origBytes != len(original) || thumbBytes != len(thumb) {
		t.Fatalf("upload record: %v status=%s bytes=%d %dx%d original=%d thumb=%d", err, status, bytesOut, width, height, origBytes, thumbBytes)
	}
	if _, err := os.Stat(app.rawPath(name)); !os.IsNotExist(err) {
		t.Fatal("the raw original was not deleted after optimising")
	}
	t.Logf("upload answered in %v; optimised file ready %v later", took.Round(time.Millisecond), waited.Round(time.Millisecond))
	t.Logf("%d KB 4000x3000 (EXIF orientation 6, GPS) -> %d KB 1200x1600, no metadata; thumbnail %d KB 300x400 (%.1f%% of the original)",
		len(original)>>10, len(served)>>10, len(thumb)>>10, 100*float64(len(served))/float64(len(original)))
}

func TestUploadKeepsTransparencyAndRejectsBadFiles(t *testing.T) {
	_, srv := newTestApp(t)
	c := newClient(t, srv)
	c.login(t)

	logo := image.NewNRGBA(image.Rect(0, 0, 2400, 1200))
	for y := 0; y < 1200; y++ {
		for x := 1200; x < 2400; x++ {
			logo.Set(x, y, color.NRGBA{200, 30, 30, 255})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, logo)
	code, res, _ := c.upload(t, "logo.png", buf.Bytes())
	if code != 201 || !strings.HasSuffix(res["url"], ".png") {
		t.Fatalf("PNG with transparency: %d %v (want a .png URL)", code, res)
	}
	served, _ := c.fetch(t, res["url"])
	img, format, err := image.Decode(bytes.NewReader(served))
	if err != nil || format != "png" || img.Bounds().Dx() != 1600 || img.Bounds().Dy() != 800 {
		t.Fatalf("served logo: %v %s %v", err, format, img.Bounds())
	}
	if _, _, _, a := img.At(10, 10).RGBA(); a != 0 {
		t.Fatalf("transparent area became opaque (alpha %d)", a)
	}

	if code, _, _ := c.upload(t, "notes.txt", []byte("not an image at all, just text")); code != 400 {
		t.Fatalf("text file: got %d, want 400", code)
	}
	if code, _, _ := c.upload(t, "broken.jpg", append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, make([]byte, 64)...)); code != 400 {
		t.Fatalf("broken JPEG: got %d, want 400", code)
	}
	anon := &client{t: t, base: c.base, http: &http.Client{}, csrf: ""}
	if code, _, _ := anon.upload(t, "x.png", buf.Bytes()); code != 403 && code != 401 {
		t.Fatalf("signed-out upload: got %d, want 401/403", code)
	}
}

func TestJPEGOrientationParser(t *testing.T) {
	if o := jpegOrientation(append([]byte{0xFF, 0xD8}, exifSegment()...)); o != 6 {
		t.Fatalf("orientation %d, want 6", o)
	}
	if o := jpegOrientation([]byte{0xFF, 0xD8, 0xFF, 0xD9}); o != 1 {
		t.Fatalf("no EXIF: orientation %d, want 1", o)
	}
	src := image.NewRGBA(image.Rect(0, 0, 3, 2)) // mark (0,0)
	src.Set(0, 0, color.RGBA{255, 0, 0, 255})
	for o, want := range map[int]image.Point{2: {2, 0}, 3: {2, 1}, 4: {0, 1}, 5: {0, 0}, 6: {1, 0}, 7: {1, 2}, 8: {0, 2}} {
		out := orient(src, o)
		if r, _, _, _ := out.At(want.X, want.Y).RGBA(); r != 0xffff {
			t.Errorf("orientation %d: marked pixel not at %v", o, want)
		}
	}
}

func TestNomineeLinksAreValidatedAndPublic(t *testing.T) {
	_, srv := newTestApp(t)
	c := newClient(t, srv)
	c.login(t)
	var ed, cat, nom struct {
		ID string `json:"id"`
	}
	c.json("POST", "/admin/editions", map[string]any{"name": "Links Test", "year": 2026}, &ed)
	c.json("POST", "/admin/editions/"+ed.ID+"/categories", map[string]any{"name": "Best Artist"}, &cat)
	if code := c.json("POST", "/admin/categories/"+cat.ID+"/nominees", map[string]any{"name": "A", "links": map[string]any{"youtube": "javascript:alert(1)"}}, nil); code != 400 {
		t.Fatalf("unsafe link accepted: %d", code)
	}
	links := map[string]any{"youtube": " https://youtube.com/@a ", "spotify": "", "made_up": "https://x.example"}
	if code := c.json("POST", "/admin/categories/"+cat.ID+"/nominees", map[string]any{"name": "A", "links": links}, &nom); code != 201 {
		t.Fatalf("create nominee: %d", code)
	}
	if code := c.json("PATCH", "/admin/nominees/"+nom.ID, map[string]any{"links": map[string]any{"youtube": "https://youtube.com/@a", "spotify": "https://open.spotify.com/artist/1"}}, nil); code != 200 {
		t.Fatalf("update links: %d", code)
	}
	var list struct {
		Items []struct {
			Links map[string]string `json:"links"`
		} `json:"items"`
	}
	c.json("GET", "/public/editions/"+ed.ID+"/nominees", nil, &list)
	if len(list.Items) != 1 || len(list.Items[0].Links) != 2 || list.Items[0].Links["spotify"] != "https://open.spotify.com/artist/1" {
		t.Fatalf("public links = %+v, want youtube and spotify only", list.Items)
	}
}

func TestDeleteVotePageOnlyOrEverything(t *testing.T) {
	_, srv := newTestApp(t)
	c := newClient(t, srv)
	c.login(t)
	type row struct {
		ID string `json:"id"`
	}
	setup := func(name string) (row, row) {
		var ed, sp row
		c.json("POST", "/admin/editions", map[string]any{"name": name, "year": 2026}, &ed)
		c.json("POST", "/admin/editions/"+ed.ID+"/sponsors", map[string]any{"name": name + " Sponsor"}, &sp)
		return ed, sp
	}
	var post row
	if code := c.json("POST", "/admin/posts", map[string]any{"title": "Site news"}, &post); code != 201 {
		t.Fatalf("create post without a vote page: %d", code)
	}
	sponsorNames := func() []string {
		var list struct {
			Items []struct {
				Name string `json:"name"`
			} `json:"items"`
		}
		c.json("GET", "/public/sponsors", nil, &list)
		names := []string{}
		for _, s := range list.Items {
			names = append(names, s.Name)
		}
		return names
	}

	pageOnly, _ := setup("Keep")
	if code := c.json("DELETE", "/admin/editions/"+pageOnly.ID, map[string]any{"password": testAdminPassword}, nil); code != 204 {
		t.Fatalf("delete vote page only: %d", code)
	}
	if got := sponsorNames(); len(got) != 1 || got[0] != "Keep Sponsor" {
		t.Fatalf("after deleting the page only, sponsors = %v, want the sponsor kept", got)
	}

	all, _ := setup("Gone")
	if code := c.json("DELETE", "/admin/editions/"+all.ID+"?with=everything", map[string]any{"password": testAdminPassword}, nil); code != 204 {
		t.Fatalf("delete everything: %d", code)
	}
	if got := sponsorNames(); len(got) != 1 || got[0] != "Keep Sponsor" {
		t.Fatalf("after deleting everything, sponsors = %v, want only the kept one", got)
	}
	var posts struct {
		Items []row `json:"items"`
	}
	c.json("GET", "/admin/posts", nil, &posts)
	found := false
	for _, p := range posts.Items {
		found = found || p.ID == post.ID
	}
	if !found {
		t.Fatal("news post was removed with a vote page")
	}
	_ = c.json("DELETE", "/admin/posts/"+post.ID, nil, nil)
}
