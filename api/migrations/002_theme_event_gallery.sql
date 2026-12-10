-- Vote page theme, cover image and live event; two sponsor types; the website gallery.

ALTER TABLE editions
  ADD COLUMN cover_url        text,
  ADD COLUMN theme_text_color text NOT NULL DEFAULT '#ffffff',
  ADD COLUMN theme_bg_color   text NOT NULL DEFAULT '#3d1f18',
  ADD COLUMN theme_template   text NOT NULL DEFAULT 'grid',
  ADD COLUMN theme_background text NOT NULL DEFAULT 'sunset',
  ADD COLUMN event_title      text,
  ADD COLUMN event_at_utc     timestamptz,
  ADD COLUMN event_venue      text,
  ADD COLUMN watch_url        text,
  ADD CONSTRAINT editions_theme_text_color CHECK (theme_text_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD CONSTRAINT editions_theme_bg_color CHECK (theme_bg_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD CONSTRAINT editions_theme_template CHECK (theme_template IN ('cards', 'progress', 'grid')),
  ADD CONSTRAINT editions_theme_background CHECK (theme_background IN ('none', 'gradient', 'ocean', 'wave', 'stripes', 'sunset', 'purple', 'rainbow'));

-- Sponsors are either partners (shown first, and in the homepage's moving board) or sponsors.
ALTER TABLE sponsors DROP CONSTRAINT IF EXISTS sponsors_tier_check;
UPDATE sponsors SET tier = 'sponsor' WHERE tier <> 'partner';
ALTER TABLE sponsors ALTER COLUMN tier SET DEFAULT 'sponsor';
ALTER TABLE sponsors ADD CONSTRAINT sponsors_tier_check CHECK (tier IN ('partner', 'sponsor'));

-- Photos on the website's Gallery page (site-wide).
CREATE TABLE gallery_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  image_url     text NOT NULL,
  title         text NOT NULL DEFAULT '',
  description   text,
  alt_text      text,
  display_order int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
