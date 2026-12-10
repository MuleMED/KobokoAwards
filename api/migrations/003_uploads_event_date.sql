-- Uploaded images and their background optimisation; the live event defaults to 31 December.

CREATE TABLE uploads (
  name           text PRIMARY KEY,            -- served file name, e.g. abc123.jpg (the URL never changes)
  thumb_name     text NOT NULL,               -- 400px thumbnail, e.g. abc123_thumb.jpg
  status         text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  source_type    text NOT NULL,               -- image/jpeg, image/png or image/webp
  original_bytes int NOT NULL,
  original_width int NOT NULL,
  original_height int NOT NULL,
  bytes          int,
  width          int,
  height         int,
  thumb_bytes    int,
  error          text,
  uploaded_by    uuid REFERENCES admins(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  processed_at   timestamptz
);

-- The awards night is on 31 December of the edition's year, 19:00 East Africa Time,
-- unless an admin sets another date.
UPDATE editions SET event_at_utc = make_timestamptz(year, 12, 31, 19, 0, 0, 'Africa/Kampala') WHERE event_at_utc IS NULL;
