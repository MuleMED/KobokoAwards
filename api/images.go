package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"golang.org/x/image/draw"
)

// Background image optimisation. An upload is answered as soon as the file is checked and saved;
// a worker then (1) decodes it, (2) turns it upright from its EXIF orientation and drops all
// metadata (camera, GPS), (3) scales it down to MaxImageEdge and a ThumbEdge thumbnail, and
// (4) re-encodes it (JPEG, or PNG when it has transparency). The result replaces the file under the
// same name, so the URL handed out at upload time never changes. Until then, requests for that URL
// wait for the optimised file: the original, with its metadata, is never served.
const (
	MaxImageEdge  = 1600 // longest side of the served image
	ThumbEdge     = 400  // longest side of the thumbnail
	JPEGQuality   = 80
	ThumbQuality  = 75
	maxPixels     = 50_000_000 // refuse decompression bombs before decoding
	processingDir = ".processing"
)

type imagePipeline struct {
	mu      sync.Mutex
	pending map[string]chan struct{} // served file name -> closed when its optimised file is in place
	slots   chan struct{}            // limits how many images are decoded at once (memory)
}

func newImagePipeline() *imagePipeline {
	workers := runtime.NumCPU() / 2
	if workers < 1 {
		workers = 1
	}
	if workers > 4 {
		workers = 4
	}
	return &imagePipeline{pending: map[string]chan struct{}{}, slots: make(chan struct{}, workers)}
}

func (p *imagePipeline) begin(names ...string) chan struct{} {
	done := make(chan struct{})
	p.mu.Lock()
	for _, n := range names {
		p.pending[n] = done
	}
	p.mu.Unlock()
	return done
}

func (p *imagePipeline) finish(done chan struct{}, names ...string) {
	p.mu.Lock()
	for _, n := range names {
		delete(p.pending, n)
	}
	p.mu.Unlock()
	close(done)
}

// waiting returns a channel to wait on while name is still being optimised, or nil.
func (p *imagePipeline) waiting(name string) <-chan struct{} {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.pending[name]
}

type uploadJob struct {
	name, thumb, sourceType string
	uploadedAt              time.Time
}

func (a *App) rawPath(name string) string {
	return filepath.Join(a.cfg.UploadDir, processingDir, name+".raw")
}

// enqueue starts the optimisation of a saved raw upload in the background.
func (a *App) enqueue(job uploadJob) {
	done := a.images.begin(job.name, job.thumb)
	go func() {
		defer a.images.finish(done, job.name, job.thumb)
		a.images.slots <- struct{}{}
		defer func() { <-a.images.slots }()
		a.optimise(job)
	}()
}

func (a *App) optimise(job uploadJob) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	started := time.Now()
	raw := a.rawPath(job.name)
	failWith := func(err error) {
		log.Printf("image %s: %v", job.name, err)
		_, _ = a.db.Exec(ctx, `UPDATE uploads SET status = 'failed', error = $2, processed_at = now() WHERE name = $1`, job.name, err.Error())
		_ = os.Remove(raw)
	}
	data, err := os.ReadFile(raw)
	if err != nil {
		failWith(err)
		return
	}
	// 1. Decode.
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		failWith(fmt.Errorf("decode: %w", err))
		return
	}
	// 2-3. Scale down, then turn upright. Re-encoding below writes no metadata at all.
	orientation := 1
	if job.sourceType == "image/jpeg" {
		orientation = jpegOrientation(data)
	}
	full := orient(fit(img, MaxImageEdge), orientation)
	thumb := fit(full, ThumbEdge)
	// 4. Re-encode.
	fullBytes, err := encodeFor(job.name, full, JPEGQuality)
	if err != nil {
		failWith(err)
		return
	}
	thumbBytes, err := encodeFor(job.thumb, thumb, ThumbQuality)
	if err != nil {
		failWith(err)
		return
	}
	// Swap in: write beside the target, then rename, so a reader never sees half a file.
	for name, b := range map[string][]byte{job.thumb: thumbBytes, job.name: fullBytes} {
		if err := writeAtomic(filepath.Join(a.cfg.UploadDir, name), b); err != nil {
			failWith(err)
			return
		}
	}
	size := full.Bounds().Size()
	_, err = a.db.Exec(ctx, `UPDATE uploads SET status = 'ready', bytes = $2, width = $3, height = $4, thumb_bytes = $5, processed_at = now() WHERE name = $1`,
		job.name, len(fullBytes), size.X, size.Y, len(thumbBytes))
	if err != nil {
		log.Printf("image %s: record: %v", job.name, err)
	}
	_ = os.Remove(raw)
	b := img.Bounds().Size()
	log.Printf("image %s: %d KB %dx%d -> %d KB %dx%d (thumb %d KB) in %v",
		job.name, len(data)>>10, b.X, b.Y, len(fullBytes)>>10, size.X, size.Y, len(thumbBytes)>>10, time.Since(started).Round(time.Millisecond))
}

// resumeUploads restarts optimisation for uploads that were still in progress when the API stopped.
func (a *App) resumeUploads(ctx context.Context) {
	rows, err := a.db.Query(ctx, `SELECT name, thumb_name, source_type, created_at FROM uploads WHERE status = 'processing'`)
	if err != nil {
		log.Printf("uploads: %v", err)
		return
	}
	var jobs []uploadJob
	for rows.Next() {
		var j uploadJob
		if rows.Scan(&j.name, &j.thumb, &j.sourceType, &j.uploadedAt) == nil {
			jobs = append(jobs, j)
		}
	}
	rows.Close()
	for _, j := range jobs {
		if _, err := os.Stat(a.rawPath(j.name)); err != nil {
			_, _ = a.db.Exec(ctx, `UPDATE uploads SET status = 'failed', error = 'original missing after restart', processed_at = now() WHERE name = $1`, j.name)
			continue
		}
		a.enqueue(j)
	}
	if len(jobs) > 0 {
		log.Printf("uploads: resumed %d image(s)", len(jobs))
	}
}

func writeAtomic(path string, b []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func encodeFor(name string, img image.Image, quality int) ([]byte, error) {
	var out bytes.Buffer
	var err error
	if filepath.Ext(name) == ".png" {
		err = (&png.Encoder{CompressionLevel: png.BestCompression}).Encode(&out, img)
	} else {
		err = jpeg.Encode(&out, img, &jpeg.Options{Quality: quality})
	}
	return out.Bytes(), err
}

// outputExt picks the served format at upload time (the URL is fixed from then on):
// PNG only for images that can be transparent, JPEG for everything else.
func outputExt(sourceType string, model color.Model) string {
	if sourceType == "image/jpeg" {
		return ".jpg"
	}
	switch m := model.(type) {
	case color.Palette:
		for _, c := range m {
			if _, _, _, alpha := c.RGBA(); alpha < 0xffff {
				return ".png"
			}
		}
		return ".jpg"
	default:
		if model == color.NRGBAModel || model == color.NRGBA64Model || model == color.NYCbCrAModel || model == color.AlphaModel || model == color.Alpha16Model {
			return ".png"
		}
		return ".jpg"
	}
}

// fit scales img down so its longest side is at most edge, keeping the aspect ratio.
func fit(img image.Image, edge int) image.Image {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= edge && h <= edge {
		return img
	}
	nw, nh := edge, h*edge/w
	if h > w {
		nw, nh = w*edge/h, edge
	}
	nw, nh = max(nw, 1), max(nh, 1)
	// Very large photos: a fast first pass to twice the size, then a sharp final pass.
	if w > 3*nw {
		mid := image.NewRGBA(image.Rect(0, 0, nw*2, nh*2))
		draw.ApproxBiLinear.Scale(mid, mid.Bounds(), img, b, draw.Src, nil)
		img, b = mid, mid.Bounds()
	}
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	draw.CatmullRom.Scale(dst, dst.Bounds(), img, b, draw.Src, nil)
	return dst
}

// orient applies an EXIF orientation (1-8) so the image displays upright without metadata.
func orient(img image.Image, o int) image.Image {
	if o < 2 || o > 8 {
		return img
	}
	b := img.Bounds()
	src, ok := img.(*image.RGBA)
	if !ok || b.Min != (image.Point{}) {
		src = image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
		draw.Draw(src, src.Bounds(), img, b.Min, draw.Src)
	}
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	dw, dh := w, h
	if o >= 5 {
		dw, dh = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		for x := 0; x < dw; x++ {
			var sx, sy int
			switch o {
			case 2:
				sx, sy = w-1-x, y
			case 3:
				sx, sy = w-1-x, h-1-y
			case 4:
				sx, sy = x, h-1-y
			case 5:
				sx, sy = y, x
			case 6:
				sx, sy = y, h-1-x
			case 7:
				sx, sy = w-1-y, h-1-x
			case 8:
				sx, sy = w-1-y, x
			}
			copy(dst.Pix[y*dst.Stride+x*4:y*dst.Stride+x*4+4], src.Pix[sy*src.Stride+sx*4:sy*src.Stride+sx*4+4])
		}
	}
	return dst
}

// jpegOrientation reads the EXIF orientation tag (0x0112) from a JPEG's APP1 segment; 1 if absent.
func jpegOrientation(b []byte) int {
	if len(b) < 4 || b[0] != 0xFF || b[1] != 0xD8 {
		return 1
	}
	for i := 2; i+4 <= len(b); {
		if b[i] != 0xFF {
			return 1
		}
		marker := b[i+1]
		switch {
		case marker == 0xFF:
			i++
			continue
		case marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7):
			i += 2
			continue
		case marker == 0xDA || marker == 0xD9:
			return 1
		}
		size := int(b[i+2])<<8 | int(b[i+3])
		if size < 2 || i+2+size > len(b) {
			return 1
		}
		if seg := b[i+4 : i+2+size]; marker == 0xE1 && len(seg) > 14 && string(seg[:6]) == "Exif\x00\x00" {
			if o := tiffOrientation(seg[6:]); o != 0 {
				return o
			}
		}
		i += 2 + size
	}
	return 1
}

func tiffOrientation(t []byte) int {
	if len(t) < 8 {
		return 0
	}
	var bo binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return 0
	}
	off := int(bo.Uint32(t[4:8]))
	if off < 8 || off+2 > len(t) {
		return 0
	}
	for k, n := 0, int(bo.Uint16(t[off:])); k < n; k++ {
		e := off + 2 + 12*k
		if e+12 > len(t) {
			return 0
		}
		if bo.Uint16(t[e:]) == 0x0112 {
			if v := int(bo.Uint16(t[e+8:])); v >= 1 && v <= 8 {
				return v
			}
			return 0
		}
	}
	return 0
}
