package main

// Voter sign-in with Google (OpenID Connect, authorization code flow with PKCE and a nonce).
//
//   /auth/voter/google/start     -> Google's account chooser
//   /auth/voter/google/callback  -> verify, create or update the voter, start a session, back to the vote page
//
// Google's answer is never trusted as given: the ID token's signature (Google's published keys), issuer,
// audience (our client ID), expiry, issue time and nonce are all checked by go-oidc and below. The voter is
// identified by the token's `sub`, never by email. There is no OTP, email code or extra form: a verified
// Google account is enough.
//
// When something goes wrong the browser is sent back to the vote page with ?signin=<reason>, which the page
// explains: cancelled, expired, failed, unverified, blocked or unavailable.

import (
	"context"
	"crypto/subtle"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const (
	googleIssuer = "https://accounts.google.com"
	oauthCookie  = "kea_oauth"
	oauthTTL     = 10 * time.Minute
	devVoterSub  = "dev-voter"
)

var errVoterBlocked = errors.New("voter is blocked")

// googleIdentity is what KEA keeps from a verified ID token.
type googleIdentity struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
}

// oidcCache holds Google's discovery document and signing keys (go-oidc refreshes the keys itself).
// A failed discovery is remembered for a few seconds so an outage does not queue every sign-in behind it.
type oidcCache struct {
	mu       sync.Mutex
	provider *oidc.Provider
	failedAt time.Time
}

var oidcHTTP = &http.Client{Timeout: 10 * time.Second}

func (a *App) googleConfigured() bool {
	return a.cfg.GoogleClientID != "" && a.cfg.GoogleClientSecret != ""
}

func withOIDCClient(ctx context.Context) context.Context {
	return oidc.ClientContext(context.WithValue(ctx, oauth2.HTTPClient, oidcHTTP), oidcHTTP)
}

func (a *App) googleProvider(ctx context.Context) (*oidc.Provider, error) {
	a.oidc.mu.Lock()
	defer a.oidc.mu.Unlock()
	if a.oidc.provider != nil {
		return a.oidc.provider, nil
	}
	if time.Since(a.oidc.failedAt) < 10*time.Second {
		return nil, errors.New("google discovery failed recently")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	issuer := a.cfg.GoogleIssuer
	if issuer == "" {
		issuer = googleIssuer
	}
	p, err := oidc.NewProvider(withOIDCClient(ctx), issuer)
	if err != nil {
		a.oidc.failedAt = time.Now()
		return nil, err
	}
	a.oidc.provider = p
	return p, nil
}

func (a *App) googleOAuth(p *oidc.Provider) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     a.cfg.GoogleClientID,
		ClientSecret: a.cfg.GoogleClientSecret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  a.cfg.APIPublicURL + "/auth/voter/google/callback",
		Scopes:       []string{oidc.ScopeOpenID, "email", "profile"},
	}
}

// safeReturn keeps the post-sign-in redirect on this website.
func safeReturn(path string) string {
	if !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") || strings.Contains(path, "\\") {
		return "/vote"
	}
	return path
}

// signinFailed sends the browser back to the page it came from with ?signin=<reason>.
func (a *App) signinFailed(w http.ResponseWriter, r *http.Request, back, reason string, err error) {
	if err != nil {
		log.Printf("voter sign-in %s: %v", reason, err)
	}
	u, perr := url.Parse(safeReturn(back))
	if perr != nil {
		u = &url.URL{Path: "/vote"}
	}
	q := u.Query()
	q.Set("signin", reason)
	u.RawQuery = q.Encode()
	http.Redirect(w, r, a.cfg.SiteURL+u.String(), http.StatusFound)
}

func (a *App) googleStart(w http.ResponseWriter, r *http.Request) {
	if a.limited(w, r, "google-start", 300, time.Minute) {
		return
	}
	ctx := r.Context()
	back := safeReturn(r.URL.Query().Get("return"))
	if !a.googleConfigured() {
		if !a.cfg.DevVoterLogin {
			a.signinFailed(w, r, back, "unavailable", nil)
			return
		}
		// Local development only (DEV_VOTER_LOGIN=true, refused when APP_ENV=production): a test voter.
		err := a.signInVoter(ctx, w, r, googleIdentity{Sub: devVoterSub, Email: "dev.voter@example.invalid", EmailVerified: true, Name: "Test voter"})
		if err != nil {
			a.signinFailed(w, r, back, "failed", err)
			return
		}
		http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
		return
	}
	p, err := a.googleProvider(ctx)
	if err != nil {
		a.signinFailed(w, r, back, "unavailable", err)
		return
	}
	state, nonce, verifier := randomToken(), randomToken(), oauth2.GenerateVerifier()
	if _, err := a.db.Exec(ctx, `INSERT INTO oauth_states (state_hash, nonce, verifier, return_to, expires_at) VALUES ($1, $2, $3, $4, $5)`,
		tokenHash(state), nonce, verifier, back, time.Now().Add(oauthTTL)); err != nil {
		a.signinFailed(w, r, back, "unavailable", err)
		return
	}
	// The cookie ties the callback to this browser; SameSite=Lax still sends it on Google's redirect back.
	a.setCookie(w, oauthCookie, state, oauthTTL, true)
	target := a.googleOAuth(p).AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "select_account"))
	http.Redirect(w, r, target, http.StatusFound)
}

func (a *App) googleCallback(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	cookie, cerr := r.Cookie(oauthCookie)
	a.setCookie(w, oauthCookie, "", -1, true)

	// The pending sign-in is deleted as it is read, so a code can be redeemed once only.
	back, nonce, verifier := "/vote", "", ""
	found := false
	if cerr == nil && cookie.Value != "" && subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(q.Get("state"))) == 1 {
		var fresh bool
		err := a.db.QueryRow(ctx, `DELETE FROM oauth_states WHERE state_hash = $1 RETURNING nonce, verifier, return_to, expires_at > now()`,
			tokenHash(cookie.Value)).Scan(&nonce, &verifier, &back, &fresh)
		found = err == nil && fresh
		back = safeReturn(back)
	}
	if e := q.Get("error"); e != "" {
		reason := "failed"
		if e == "access_denied" {
			reason = "cancelled"
		}
		a.signinFailed(w, r, back, reason, nil)
		return
	}
	if !found {
		// A repeated callback (back button, double tap) or one that took too long.
		if a.sessionSubject(r, "voter") != "" {
			http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
			return
		}
		a.signinFailed(w, r, back, "expired", nil)
		return
	}
	code := q.Get("code")
	if code == "" {
		a.signinFailed(w, r, back, "failed", errors.New("callback without code"))
		return
	}
	p, err := a.googleProvider(ctx)
	if err != nil {
		a.signinFailed(w, r, back, "unavailable", err)
		return
	}
	ctx, cancel := context.WithTimeout(withOIDCClient(ctx), 10*time.Second)
	defer cancel()
	tok, err := a.googleOAuth(p).Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		reason := "unavailable"
		var re *oauth2.RetrieveError
		if errors.As(err, &re) && re.Response != nil && re.Response.StatusCode < 500 {
			reason = "failed" // Google answered and refused the code; a 5xx is an outage
		}
		a.signinFailed(w, r, back, reason, err)
		return
	}
	raw, _ := tok.Extra("id_token").(string)
	id, err := a.verifyGoogleToken(ctx, p, raw, nonce)
	if err != nil {
		a.signinFailed(w, r, back, "failed", err)
		return
	}
	if id.Email == "" || !id.EmailVerified {
		a.signinFailed(w, r, back, "unverified", nil)
		return
	}
	if err := a.signInVoter(ctx, w, r, id); errors.Is(err, errVoterBlocked) {
		a.signinFailed(w, r, back, "blocked", nil)
		return
	} else if err != nil {
		a.signinFailed(w, r, back, "unavailable", err)
		return
	}
	http.Redirect(w, r, a.cfg.SiteURL+back, http.StatusFound)
}

// verifyGoogleToken checks the ID token (signature, issuer, audience and expiry by go-oidc; nonce and
// issue time here) and returns its identity claims.
func (a *App) verifyGoogleToken(ctx context.Context, p *oidc.Provider, raw, nonce string) (googleIdentity, error) {
	var id googleIdentity
	if raw == "" {
		return id, errors.New("no id_token in the token response")
	}
	tok, err := p.Verifier(&oidc.Config{ClientID: a.cfg.GoogleClientID}).Verify(ctx, raw)
	if err != nil {
		return id, err
	}
	if nonce == "" || subtle.ConstantTimeCompare([]byte(tok.Nonce), []byte(nonce)) != 1 {
		return id, errors.New("id_token nonce does not match")
	}
	if now := time.Now(); tok.IssuedAt.After(now.Add(5*time.Minute)) || tok.IssuedAt.Before(now.Add(-oauthTTL-5*time.Minute)) {
		return id, errors.New("id_token issue time out of range")
	}
	if err := tok.Claims(&id); err != nil {
		return id, err
	}
	if id.Sub == "" || id.Sub != tok.Subject {
		return id, errors.New("id_token has no subject")
	}
	id.Email = strings.ToLower(strings.TrimSpace(id.Email))
	if len(id.Name) > 200 {
		id.Name = id.Name[:200]
	}
	if !strings.HasPrefix(id.Picture, "https://") || len(id.Picture) > 1000 {
		id.Picture = ""
	}
	return id, nil
}

// signInVoter creates or updates the voter for this Google account and starts a fresh session.
// The account is found by `sub` only; email, name and photo are refreshed on every sign-in.
func (a *App) signInVoter(ctx context.Context, w http.ResponseWriter, r *http.Request, id googleIdentity) error {
	var voterID, status string
	err := a.db.QueryRow(ctx, `INSERT INTO voters (google_sub, email, email_verified, name, picture_url, last_login_at)
		VALUES ($1, $2, $3, $4, $5, now())
		ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, email_verified = EXCLUDED.email_verified,
			name = coalesce(EXCLUDED.name, voters.name), picture_url = coalesce(EXCLUDED.picture_url, voters.picture_url),
			last_login_at = now()
		RETURNING id, status`, id.Sub, id.Email, id.EmailVerified, nullable(id.Name), nullable(id.Picture)).Scan(&voterID, &status)
	if err != nil {
		return err
	}
	if status == "blocked" {
		return errVoterBlocked
	}
	// Never keep a session token the browser arrived with (session fixation): drop it, issue a new one.
	if c, err := r.Cookie(voterCookie); err == nil && c.Value != "" {
		_, _ = a.db.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash(c.Value))
	}
	return a.startSession(ctx, w, "voter", voterID)
}
