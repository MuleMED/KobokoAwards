package main

import (
	"bytes"
	"fmt"
	"image"
	"io"
	"log"
	"net/http"
	"net/smtp"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	_ "golang.org/x/image/webp" // decode WebP uploads
)

const maxUpload = 15 << 20

// upload checks a PNG, JPEG or WebP (up to 15 MB) from its header only, saves it and answers at once
// with its final URL. Optimisation runs in the background (images.go); the URL serves the optimised
// file as soon as it is ready, and waits for it until then.
func (a *App) upload(w http.ResponseWriter, r *http.Request, me adminUser) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload+64<<10)
	file, _, err := r.FormFile("file")
	if err != nil {
		if strings.Contains(err.Error(), "too large") {
			writeError(w, 413, "too_large", "The file is larger than 15 MB.")
			return
		}
		writeError(w, 400, "no_file", "Choose a file to upload.")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxUpload+1))
	if err != nil || len(data) > maxUpload {
		writeError(w, 413, "too_large", "The file is larger than 15 MB.")
		return
	}
	kind := http.DetectContentType(data)
	if kind != "image/png" && kind != "image/jpeg" && kind != "image/webp" {
		writeError(w, 400, "bad_type", "Upload a PNG, JPEG or WebP image.")
		return
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 {
		writeError(w, 400, "bad_type", "That image could not be read.")
		return
	}
	if cfg.Width*cfg.Height > maxPixels {
		writeError(w, 400, "too_large", "The image is too large. Use one under 50 megapixels.")
		return
	}
	ext := outputExt(kind, cfg.ColorModel)
	base := strings.ToLower(randomToken()[:24])
	job := uploadJob{name: base + ext, thumb: base + "_thumb" + ext, sourceType: kind}
	if err := os.WriteFile(a.rawPath(job.name), data, 0o600); err != nil {
		fail(w, r, err)
		return
	}
	_, err = a.db.Exec(r.Context(), `INSERT INTO uploads (name, thumb_name, source_type, original_bytes, original_width, original_height, uploaded_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`, job.name, job.thumb, kind, len(data), cfg.Width, cfg.Height, me.ID)
	if err != nil {
		_ = os.Remove(a.rawPath(job.name))
		fail(w, r, err)
		return
	}
	a.enqueue(job)
	a.audit(r.Context(), me, "upload", job.name)
	writeJSON(w, 201, map[string]string{
		"url":           a.cfg.FilesBaseURL + "/" + job.name,
		"thumbnail_url": a.cfg.FilesBaseURL + "/" + job.thumb,
		"status":        "processing",
	})
}

var fileName = regexp.MustCompile(`^[a-z0-9_-]{8,64}\.(png|jpg)$`)

func (a *App) serveFile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !fileName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	// Still being optimised: wait for the finished file rather than serve the original.
	if done := a.images.waiting(name); done != nil {
		select {
		case <-done:
		case <-r.Context().Done():
			return
		case <-time.After(60 * time.Second):
			w.Header().Set("Retry-After", "5")
			writeError(w, 503, "processing", "The image is still being prepared.")
			return
		}
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	http.ServeFile(w, r, filepath.Join(a.cfg.UploadDir, name))
}

// sendMail sends through SMTP_ADDR, or logs the message when no mail server is configured.
func (a *App) sendMail(to, subject, body string) error {
	if a.cfg.SMTPAddr == "" {
		log.Printf("EMAIL (no SMTP_ADDR set, not sent) to %s: %s\n%s", to, subject, body)
		return nil
	}
	host := strings.Split(a.cfg.SMTPAddr, ":")[0]
	var auth smtp.Auth
	if a.cfg.SMTPUser != "" {
		auth = smtp.PlainAuth("", a.cfg.SMTPUser, a.cfg.SMTPPass, host)
	}
	msg := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s", a.cfg.MailFrom, to, subject, strings.ReplaceAll(body, "\n", "\r\n"))
	from := a.cfg.MailFrom
	if i := strings.Index(from, "<"); i >= 0 {
		from = strings.Trim(from[i:], "<>")
	}
	return smtp.SendMail(a.cfg.SMTPAddr, auth, from, []string{to}, []byte(msg))
}

func (a *App) routes() http.Handler {
	if a.tallies == nil {
		interval, maxStreams := a.cfg.StreamInterval, a.cfg.MaxStreams
		if interval <= 0 {
			interval = 2 * time.Second
		}
		if maxStreams <= 0 {
			maxStreams = 10000
		}
		a.tallies = newTallyHub(a, interval, maxStreams)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := a.db.Ping(r.Context()); err != nil {
			writeError(w, 503, "db", "database unavailable")
			return
		}
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/v1/files/{name}", a.serveFile)
	a.publicRoutes(mux)
	a.voterRoutes(mux)
	a.adminRoutes(mux)
	a.galleryRoutes(mux)
	mux.HandleFunc("/api/v1/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, 404, "not_found", "No such endpoint.")
	})
	return a.middleware(mux)
}
