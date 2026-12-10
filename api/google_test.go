package main

// Voter sign-in tests against a fake Google: a local OpenID provider with discovery, published keys and a
// token endpoint that checks PKCE and returns RS256-signed ID tokens. The API code under test is the real
// one (go-oidc does the signature, issuer, audience and expiry checks); only Google is replaced.

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
)

const testClientID = "kea-test-client.apps.googleusercontent.com"

type fakeGrant struct {
	challenge string
	claims    map[string]any
}

type fakeGoogle struct {
	srv        *httptest.Server
	key        *rsa.PrivateKey
	signKey    *rsa.PrivateKey // normally key; a different key forges the signature
	mu         sync.Mutex
	grants     map[string]fakeGrant
	tokenCalls int
	tokenDown  bool
}

func newFakeGoogle(t *testing.T) *fakeGoogle {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	g := &fakeGoogle{key: key, signKey: key, grants: map[string]fakeGrant{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"issuer": g.srv.URL, "authorization_endpoint": g.srv.URL + "/authorize", "token_endpoint": g.srv.URL + "/token",
			"jwks_uri": g.srv.URL + "/certs", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("GET /certs", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &g.key.PublicKey, KeyID: "k1", Algorithm: "RS256", Use: "sig"}}})
	})
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.tokenCalls++
		if g.tokenDown {
			http.Error(w, "unavailable", 503)
			return
		}
		_ = r.ParseForm()
		id, secret, ok := r.BasicAuth()
		if !ok {
			id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
		}
		grant, found := g.grants[r.PostForm.Get("code")]
		delete(g.grants, r.PostForm.Get("code")) // codes are single use
		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if id != testClientID || secret != "test-secret" || !found || base64.RawURLEncoding.EncodeToString(sum[:]) != grant.challenge {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "at", "token_type": "Bearer", "expires_in": 3600, "id_token": g.sign(t, grant.claims)})
	})
	g.srv = httptest.NewServer(mux)
	t.Cleanup(g.srv.Close)
	return g
}

func (g *fakeGoogle) sign(t *testing.T, claims map[string]any) string {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: g.signKey, KeyID: "k1"}}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := json.Marshal(claims)
	obj, err := signer.Sign(payload)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := obj.CompactSerialize()
	return raw
}

// consent plays the person choosing their account at Google: it returns a code for this sign-in.
func (g *fakeGoogle) consent(challenge string, claims map[string]any) string {
	g.mu.Lock()
	defer g.mu.Unlock()
	code := randomToken()
	g.grants[code] = fakeGrant{challenge: challenge, claims: claims}
	return code
}

// googleBrowser is one browser: its own cookies, and it does not follow redirects so each hop can be checked.
type googleBrowser struct {
	t    *testing.T
	api  string
	http *http.Client
}

func newGoogleBrowser(t *testing.T, srv *httptest.Server) *googleBrowser {
	jar, _ := cookiejar.New(nil)
	return &googleBrowser{t: t, api: srv.URL + "/api/v1", http: &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (b *googleBrowser) get(path string) (*http.Response, []byte) {
	b.t.Helper()
	res, err := b.http.Get(b.api + path)
	if err != nil {
		b.t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	return res, body
}

// start begins sign-in and returns Google's authorize URL parameters.
func (b *googleBrowser) start(back string) url.Values {
	b.t.Helper()
	res, _ := b.get("/auth/voter/google/start?return=" + url.QueryEscape(back))
	if res.StatusCode != 302 {
		b.t.Fatalf("start: status %d", res.StatusCode)
	}
	loc, _ := url.Parse(res.Header.Get("Location"))
	if loc.Path != "/authorize" {
		b.t.Fatalf("start went to %s, not Google", loc)
	}
	return loc.Query()
}

// callback returns where the API sent the browser after Google's redirect back.
func (b *googleBrowser) callback(q url.Values) string {
	b.t.Helper()
	res, _ := b.get("/auth/voter/google/callback?" + q.Encode())
	if res.StatusCode != 302 {
		b.t.Fatalf("callback: status %d", res.StatusCode)
	}
	return res.Header.Get("Location")
}

func (b *googleBrowser) me() (int, map[string]any) {
	res, body := b.get("/auth/voter/me")
	out := map[string]any{}
	_ = json.Unmarshal(body, &out)
	return res.StatusCode, out
}

func googleClaims(g *fakeGoogle, nonce, sub, email string) map[string]any {
	now := time.Now()
	return map[string]any{
		"iss": g.srv.URL, "aud": testClientID, "sub": sub, "email": email, "email_verified": true,
		"name": "Amina Okello", "picture": "https://lh3.googleusercontent.com/a/photo", "nonce": nonce,
		"iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
	}
}

func newGoogleApp(t *testing.T) (*App, *httptest.Server, *fakeGoogle) {
	app, srv := newTestApp(t)
	g := newFakeGoogle(t)
	app.cfg.GoogleClientID, app.cfg.GoogleClientSecret, app.cfg.GoogleIssuer = testClientID, "test-secret", g.srv.URL
	return app, srv, g
}

// signIn runs the whole flow for one Google account and returns where the browser ended up.
func (b *googleBrowser) signIn(g *fakeGoogle, back string, edit func(claims map[string]any)) string {
	b.t.Helper()
	q := b.start(back)
	claims := googleClaims(g, q.Get("nonce"), "google-sub-1", "Amina@Example.com")
	if edit != nil {
		edit(claims)
	}
	code := g.consent(q.Get("code_challenge"), claims)
	return b.callback(url.Values{"state": {q.Get("state")}, "code": {code}})
}

func signinReason(t *testing.T, location string) string {
	t.Helper()
	u, err := url.Parse(location)
	if err != nil {
		t.Fatal(err)
	}
	return u.Query().Get("signin")
}

func TestGoogleSignInHappyPath(t *testing.T) {
	app, srv, g := newGoogleApp(t)
	b := newGoogleBrowser(t, srv)

	q := b.start("/vote/kea-2026?category=x")
	for key, want := range map[string]string{
		"client_id": testClientID, "response_type": "code", "code_challenge_method": "S256", "prompt": "select_account",
		"redirect_uri": "http://localhost:3100/api/v1/auth/voter/google/callback",
	} {
		if q.Get(key) != want {
			t.Errorf("authorize %s = %q, want %q", key, q.Get(key), want)
		}
	}
	if q.Get("state") == "" || q.Get("nonce") == "" || len(q.Get("code_challenge")) < 43 {
		t.Fatalf("missing state, nonce or PKCE challenge: %v", q)
	}
	if !strings.Contains(q.Get("scope"), "openid") || !strings.Contains(q.Get("scope"), "email") || !strings.Contains(q.Get("scope"), "profile") {
		t.Errorf("scope = %q", q.Get("scope"))
	}
	// Nothing secret reaches the browser: the cookie is only the state, HttpOnly.
	for _, c := range b.http.Jar.Cookies(mustURL(srv.URL)) {
		if c.Name == oauthCookie && c.Value != q.Get("state") {
			t.Errorf("oauth cookie carries more than the state")
		}
	}

	code := g.consent(q.Get("code_challenge"), googleClaims(g, q.Get("nonce"), "google-sub-1", "Amina@Example.com"))
	if loc := b.callback(url.Values{"state": {q.Get("state")}, "code": {code}}); loc != "http://localhost:3100/vote/kea-2026?category=x" {
		t.Fatalf("after sign-in went to %s", loc)
	}
	status, me := b.me()
	if status != 200 || me["email"] != "amina@example.com" || me["name"] != "Amina Okello" || me["picture_url"] != "https://lh3.googleusercontent.com/a/photo" {
		t.Fatalf("me = %d %v", status, me)
	}

	var sub, email string
	var verified bool
	var lastLogin *time.Time
	if err := app.db.QueryRow(context.Background(), `SELECT google_sub, email, email_verified, last_login_at FROM voters`).Scan(&sub, &email, &verified, &lastLogin); err != nil {
		t.Fatal(err)
	}
	if sub != "google-sub-1" || email != "amina@example.com" || !verified || lastLogin == nil {
		t.Errorf("voter row = %s %s %v %v", sub, email, verified, lastLogin)
	}
	var pending int
	_ = app.db.QueryRow(context.Background(), `SELECT count(*) FROM oauth_states`).Scan(&pending)
	if pending != 0 {
		t.Errorf("%d sign-in states left after use", pending)
	}
}

func TestGoogleIdentityIsTheSubNotTheEmail(t *testing.T) {
	app, srv, g := newGoogleApp(t)
	ctx := context.Background()
	voterID := func() string {
		var id string
		if err := app.db.QueryRow(ctx, `SELECT id FROM voters WHERE google_sub = 'google-sub-1'`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}

	newGoogleBrowser(t, srv).signIn(g, "/vote", nil)
	first := voterID()

	// Same Google account, new email: same voter, email updated. (The old code failed with a 500 here.)
	b := newGoogleBrowser(t, srv)
	if loc := b.signIn(g, "/vote", func(c map[string]any) { c["email"] = "amina.new@example.com" }); signinReason(t, loc) != "" {
		t.Fatalf("email change: %s", loc)
	}
	if voterID() != first {
		t.Fatal("a changed email created a new voter")
	}
	if _, me := b.me(); me["email"] != "amina.new@example.com" || me["id"] != first {
		t.Fatalf("me after email change = %v", me)
	}

	// A different Google account that now has the old email is a different voter, never merged.
	other := newGoogleBrowser(t, srv)
	other.signIn(g, "/vote", func(c map[string]any) { c["sub"] = "google-sub-2"; c["email"] = "amina@example.com" })
	if _, me := other.me(); me["id"] == first || me["id"] == nil {
		t.Fatalf("a second Google account took over voter %s: %v", first, me)
	}
	var n int
	_ = app.db.QueryRow(ctx, `SELECT count(*) FROM voters`).Scan(&n)
	if n != 2 {
		t.Fatalf("%d voters, want 2", n)
	}

	// Signing in again (any browser) adds no row.
	newGoogleBrowser(t, srv).signIn(g, "/vote", nil)
	_ = app.db.QueryRow(ctx, `SELECT count(*) FROM voters`).Scan(&n)
	if n != 2 {
		t.Fatalf("repeat sign-in made a new voter: %d", n)
	}
}

func TestGoogleSignInRejectsBadTokens(t *testing.T) {
	cases := []struct {
		name   string
		edit   func(c map[string]any, g *fakeGoogle)
		reason string
	}{
		{"wrong audience", func(c map[string]any, g *fakeGoogle) { c["aud"] = "someone-elses-client" }, "failed"},
		{"wrong issuer", func(c map[string]any, g *fakeGoogle) { c["iss"] = "https://evil.example" }, "failed"},
		{"expired", func(c map[string]any, g *fakeGoogle) {
			c["iat"], c["exp"] = time.Now().Add(-2*time.Hour).Unix(), time.Now().Add(-time.Hour).Unix()
		}, "failed"},
		{"issued in the future", func(c map[string]any, g *fakeGoogle) {
			c["iat"], c["exp"] = time.Now().Add(time.Hour).Unix(), time.Now().Add(2*time.Hour).Unix()
		}, "failed"},
		{"wrong nonce", func(c map[string]any, g *fakeGoogle) { c["nonce"] = "replayed-from-another-sign-in" }, "failed"},
		{"no subject", func(c map[string]any, g *fakeGoogle) { delete(c, "sub") }, "failed"},
		{"forged signature", func(c map[string]any, g *fakeGoogle) {
			g.signKey, _ = rsa.GenerateKey(rand.Reader, 2048)
		}, "failed"},
		{"unverified email", func(c map[string]any, g *fakeGoogle) { c["email_verified"] = false }, "unverified"},
		{"no email", func(c map[string]any, g *fakeGoogle) { delete(c, "email"); delete(c, "email_verified") }, "unverified"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app, srv, g := newGoogleApp(t)
			b := newGoogleBrowser(t, srv)
			loc := b.signIn(g, "/vote", func(c map[string]any) { tc.edit(c, g) })
			if got := signinReason(t, loc); got != tc.reason {
				t.Fatalf("signin = %q (%s), want %q", got, loc, tc.reason)
			}
			if status, _ := b.me(); status != 401 {
				t.Fatalf("signed in anyway: %d", status)
			}
			var n int
			_ = app.db.QueryRow(context.Background(), `SELECT count(*) FROM voters`).Scan(&n)
			if n != 0 {
				t.Fatalf("a voter was created from a bad token")
			}
		})
	}
}

func TestGoogleCallbackStatePKCEAndReplays(t *testing.T) {
	app, srv, g := newGoogleApp(t)

	t.Run("code issued for another sign-in (PKCE)", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		q := b.start("/vote")
		code := g.consent("a-challenge-this-browser-never-made", googleClaims(g, q.Get("nonce"), "s", "a@example.com"))
		if r := signinReason(t, b.callback(url.Values{"state": {q.Get("state")}, "code": {code}})); r != "failed" {
			t.Fatalf("signin = %q", r)
		}
	})
	t.Run("state does not match this browser", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		q := b.start("/vote")
		code := g.consent(q.Get("code_challenge"), googleClaims(g, q.Get("nonce"), "s", "a@example.com"))
		if r := signinReason(t, b.callback(url.Values{"state": {"forged"}, "code": {code}})); r != "expired" {
			t.Fatalf("signin = %q", r)
		}
	})
	t.Run("callback in a browser that never started", func(t *testing.T) {
		starter := newGoogleBrowser(t, srv)
		q := starter.start("/vote")
		code := g.consent(q.Get("code_challenge"), googleClaims(g, q.Get("nonce"), "s", "a@example.com"))
		victim := newGoogleBrowser(t, srv) // login CSRF: someone else's code pushed into this browser
		if r := signinReason(t, victim.callback(url.Values{"state": {q.Get("state")}, "code": {code}})); r != "expired" {
			t.Fatalf("signin = %q", r)
		}
		if status, _ := victim.me(); status != 401 {
			t.Fatal("victim browser was signed in")
		}
	})
	t.Run("sign-in that took too long", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		q := b.start("/vote")
		_, _ = app.db.Exec(context.Background(), `UPDATE oauth_states SET expires_at = now() - interval '1 second'`)
		code := g.consent(q.Get("code_challenge"), googleClaims(g, q.Get("nonce"), "s", "a@example.com"))
		if r := signinReason(t, b.callback(url.Values{"state": {q.Get("state")}, "code": {code}})); r != "expired" {
			t.Fatalf("signin = %q", r)
		}
	})
	t.Run("duplicate callback", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		q := b.start("/vote/kea")
		code := g.consent(q.Get("code_challenge"), googleClaims(g, q.Get("nonce"), "dup", "dup@example.com"))
		cb := url.Values{"state": {q.Get("state")}, "code": {code}}
		g.mu.Lock()
		calls := g.tokenCalls
		g.mu.Unlock()
		if loc := b.callback(cb); signinReason(t, loc) != "" {
			t.Fatalf("first callback: %s", loc)
		}
		// Same browser repeats it (double tap, back button): still signed in, no error, no second exchange.
		if loc := b.callback(cb); loc != "http://localhost:3100/vote" {
			t.Fatalf("repeat in a signed-in browser went to %s", loc)
		}
		// Replayed from somewhere else: refused.
		if r := signinReason(t, newGoogleBrowser(t, srv).callback(cb)); r != "expired" {
			t.Fatalf("replay elsewhere: %q", r)
		}
		g.mu.Lock()
		defer g.mu.Unlock()
		if g.tokenCalls-calls != 1 {
			t.Fatalf("the code was exchanged %d times", g.tokenCalls-calls)
		}
	})
	t.Run("cancelled at Google", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		q := b.start("/vote/kea")
		loc := b.callback(url.Values{"state": {q.Get("state")}, "error": {"access_denied"}})
		if !strings.HasPrefix(loc, "http://localhost:3100/vote/kea?") || signinReason(t, loc) != "cancelled" {
			t.Fatalf("cancel went to %s", loc)
		}
	})
	t.Run("return path stays on this site", func(t *testing.T) {
		b := newGoogleBrowser(t, srv)
		loc := b.signIn(g, "//evil.example/steal", nil)
		if loc != "http://localhost:3100/vote" {
			t.Fatalf("went to %s", loc)
		}
	})
}

func TestGoogleUnavailableAndBlocked(t *testing.T) {
	app, srv, g := newGoogleApp(t)

	g.tokenDown = true
	if r := signinReason(t, newGoogleBrowser(t, srv).signIn(g, "/vote", nil)); r != "unavailable" {
		t.Fatalf("token endpoint down: %q", r)
	}
	g.tokenDown = false

	newGoogleBrowser(t, srv).signIn(g, "/vote", nil)
	_, _ = app.db.Exec(context.Background(), `UPDATE voters SET status = 'blocked'`)
	b := newGoogleBrowser(t, srv)
	if r := signinReason(t, b.signIn(g, "/vote", nil)); r != "blocked" {
		t.Fatalf("blocked voter: %q", r)
	}
	if status, _ := b.me(); status != 401 {
		t.Fatal("blocked voter got a session")
	}

	// Google itself cannot be reached: a fresh app has no cached discovery document.
	app2, srv2 := newTestApp(t)
	app2.cfg.GoogleClientID, app2.cfg.GoogleClientSecret, app2.cfg.GoogleIssuer = testClientID, "test-secret", "http://127.0.0.1:9"
	res, _ := newGoogleBrowser(t, srv2).get("/auth/voter/google/start?return=/vote")
	if res.StatusCode != 302 || signinReason(t, res.Header.Get("Location")) != "unavailable" {
		t.Fatalf("Google unreachable: %d %s", res.StatusCode, res.Header.Get("Location"))
	}
}

func TestGoogleNotConfigured(t *testing.T) {
	app, srv := newTestApp(t)
	b := newGoogleBrowser(t, srv)
	res, _ := b.get("/auth/voter/google/start?return=/vote")
	if signinReason(t, res.Header.Get("Location")) != "unavailable" {
		t.Fatalf("no Google settings: %s", res.Header.Get("Location"))
	}
	// Local development only: the test voter, under its fixed id.
	app.cfg.DevVoterLogin = true
	res, _ = b.get("/auth/voter/google/start?return=/vote")
	if res.Header.Get("Location") != "http://localhost:3100/vote" {
		t.Fatalf("dev login went to %s", res.Header.Get("Location"))
	}
	var sub string
	_ = app.db.QueryRow(context.Background(), `SELECT google_sub FROM voters`).Scan(&sub)
	if sub != devVoterSub {
		t.Fatalf("dev voter sub = %q", sub)
	}
}

func TestVoterSessionRotationLogoutAndExpiry(t *testing.T) {
	app, srv, g := newGoogleApp(t)
	ctx := context.Background()
	b := newGoogleBrowser(t, srv)
	b.signIn(g, "/vote", nil)
	sessionToken := func() string {
		for _, c := range b.http.Jar.Cookies(mustURL(srv.URL)) {
			if c.Name == voterCookie {
				return c.Value
			}
		}
		return ""
	}
	first := sessionToken()

	// Signing in again replaces the session token; the old one stops working.
	b.signIn(g, "/vote", func(c map[string]any) { c["sub"] = "google-sub-2" })
	second := sessionToken()
	if second == "" || second == first {
		t.Fatal("session token was not rotated")
	}
	var old int
	_ = app.db.QueryRow(ctx, `SELECT count(*) FROM sessions WHERE token_hash = $1`, tokenHash(first)).Scan(&old)
	if old != 0 {
		t.Fatal("the previous session still exists")
	}

	// Logout needs the CSRF header, then ends the session on the server.
	_, body := b.get("/auth/voter/csrf")
	var csrf struct {
		Token string `json:"csrf_token"`
	}
	_ = json.Unmarshal(body, &csrf)
	post := func(withCSRF bool) int {
		req, _ := http.NewRequest("POST", b.api+"/auth/voter/logout", nil)
		if withCSRF {
			req.Header.Set("X-CSRF-Token", csrf.Token)
		}
		res, err := b.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if post(false) != 403 {
		t.Fatal("logout without CSRF was accepted")
	}
	if post(true) != 200 {
		t.Fatal("logout failed")
	}
	if status, _ := b.me(); status != 401 {
		t.Fatal("still signed in after logout")
	}
	var left int
	_ = app.db.QueryRow(ctx, `SELECT count(*) FROM sessions WHERE token_hash = $1`, tokenHash(second)).Scan(&left)
	if left != 0 {
		t.Fatal("logout left the session on the server")
	}

	// An expired session is refused, and voting without a session is refused.
	b2 := newGoogleBrowser(t, srv)
	b2.signIn(g, "/vote", nil)
	_, _ = app.db.Exec(ctx, `UPDATE sessions SET expires_at = now() - interval '1 second'`)
	if status, _ := b2.me(); status != 401 {
		t.Fatal("an expired session still works")
	}
	if res, _ := b2.get("/voter/voting/eligibility?category_id=00000000-0000-0000-0000-000000000000"); res.StatusCode != 401 {
		t.Fatalf("eligibility without a session: %d", res.StatusCode)
	}
}

func mustURL(s string) *url.URL {
	u, _ := url.Parse(s)
	return u
}
