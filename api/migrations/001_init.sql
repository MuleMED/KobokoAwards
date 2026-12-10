-- KEA backend schema. Times are timestamptz (UTC); the website shows them in EAT.

CREATE TABLE admins (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  username      text NOT NULL,
  email         text NOT NULL UNIQUE,
  phone         text,
  avatar_url    text,
  role          text NOT NULL CHECK (role IN ('super_admin', 'admin')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited')),
  password_hash text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Exactly one super admin.
CREATE UNIQUE INDEX admins_one_super ON admins (role) WHERE role = 'super_admin';

CREATE TABLE voters (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL UNIQUE,
  google_sub text UNIQUE,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  flagged    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Opaque session tokens; only their SHA-256 is stored.
CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('admin', 'voter')),
  subject_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_subject ON sessions (kind, subject_id);

-- Password reset and invite links (single use).
CREATE TABLE password_tokens (
  token_hash bytea PRIMARY KEY,
  admin_id   uuid NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

CREATE TABLE editions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    text NOT NULL,
  slug                    text NOT NULL UNIQUE,
  year                    int  NOT NULL,
  description             text,
  logo_url                text,
  voting_state            text NOT NULL DEFAULT 'scheduled' CHECK (voting_state IN ('scheduled', 'open', 'paused', 'closed')),
  voting_opens_at_utc     timestamptz,
  voting_closes_at_utc    timestamptz,
  show_public_results     boolean NOT NULL DEFAULT true,
  nominations_open        boolean NOT NULL DEFAULT false,
  sponsor_placement       text NOT NULL DEFAULT 'both' CHECK (sponsor_placement IN ('hero', 'footer', 'both')),
  published_at_utc        timestamptz,
  has_unpublished_changes boolean NOT NULL DEFAULT true,
  winners_published       boolean NOT NULL DEFAULT false,
  winners_published_at    timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id    uuid NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
  name          text NOT NULL,
  description   text,
  nominee_kind  text NOT NULL DEFAULT 'artist' CHECK (nominee_kind IN ('artist', 'song', 'album')),
  display_order int  NOT NULL DEFAULT 0
);
CREATE INDEX categories_edition ON categories (edition_id, display_order);

CREATE TABLE nominees (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id   uuid NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  name          text NOT NULL,
  work_title    text,
  bio           text,
  image_url     text,
  details       jsonb NOT NULL DEFAULT '[]',
  display_order int   NOT NULL DEFAULT 0
);
CREATE INDEX nominees_category ON nominees (category_id, display_order);

CREATE TABLE votes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voter_id    uuid NOT NULL REFERENCES voters (id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  nominee_id  uuid NOT NULL REFERENCES nominees (id) ON DELETE CASCADE,
  cast_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX votes_voter_category ON votes (voter_id, category_id, cast_at DESC);
CREATE INDEX votes_nominee ON votes (nominee_id);
CREATE INDEX votes_category_time ON votes (category_id, cast_at);

-- Replaying an Idempotency-Key returns the first result.
CREATE TABLE vote_idempotency (
  voter_id uuid NOT NULL REFERENCES voters (id) ON DELETE CASCADE,
  key      text NOT NULL,
  vote_id  uuid NOT NULL REFERENCES votes (id) ON DELETE CASCADE,
  PRIMARY KEY (voter_id, key)
);

CREATE TABLE nomination_submissions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id  uuid NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  nominee_name text NOT NULL,
  work_title   text,
  reason       text,
  image_url    text,
  submitted_by text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined'))
);

CREATE TABLE sponsors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id    uuid NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
  name          text NOT NULL,
  logo_url      text,
  website_url   text,
  description   text,
  tier          text NOT NULL DEFAULT 'partner' CHECK (tier IN ('title', 'gold', 'silver', 'partner')),
  visible       boolean NOT NULL DEFAULT true,
  display_order int NOT NULL DEFAULT 0
);

-- News and journal posts are site-wide (the admin edits them from any vote page).
CREATE TABLE posts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text NOT NULL UNIQUE,
  title           text NOT NULL,
  excerpt         text,
  body            text NOT NULL DEFAULT '',
  cover_image_url text,
  post_type       text NOT NULL DEFAULT 'news' CHECK (post_type IN ('news', 'journal', 'announcement')),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'published')),
  visibility      text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'hidden')),
  pinned          boolean NOT NULL DEFAULT false,
  author          text NOT NULL,
  publish_at      timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Website links (one row).
CREATE TABLE site_profile (
  id                   int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  instagram_url        text NOT NULL DEFAULT '',
  facebook_url         text NOT NULL DEFAULT '',
  tiktok_url           text NOT NULL DEFAULT '',
  x_url                text NOT NULL DEFAULT '',
  youtube_url          text NOT NULL DEFAULT '',
  whatsapp_channel_url text NOT NULL DEFAULT 'https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D'
);
INSERT INTO site_profile (id) VALUES (1);

-- Editable page content (terms, privacy, events, gallery, rules...). Empty means the website's defaults.
CREATE TABLE site_content (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id  uuid REFERENCES editions (id) ON DELETE CASCADE,
  content_key text NOT NULL,
  title       text,
  body        jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX site_content_key ON site_content (coalesce(edition_id, '00000000-0000-0000-0000-000000000000'::uuid), content_key);

CREATE TABLE faqs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id    uuid NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
  question      text NOT NULL,
  answer        text NOT NULL,
  display_order int NOT NULL DEFAULT 0
);

CREATE TABLE membership_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  email        text NOT NULL,
  phone        text,
  category     text,
  bio          text,
  social_links jsonb NOT NULL DEFAULT '[]',
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Who changed what in the admin console.
CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  admin_id   uuid,
  action     text NOT NULL,
  target     text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Voting stops by itself at the closing time even if an admin forgets to close it.
CREATE FUNCTION edition_state(state text, closes_at timestamptz) RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT CASE WHEN state = 'open' AND closes_at IS NOT NULL AND closes_at <= now() THEN 'closed' ELSE state END $$;

-- "Song — Artist" for songs and albums, the name otherwise.
CREATE FUNCTION nominee_label(name text, work_title text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN coalesce(work_title, '') <> '' THEN work_title || ' — ' || name ELSE name END $$;
