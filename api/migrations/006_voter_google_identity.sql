-- Voters are identified by Google's stable account id (sub), not by email.
-- Email can change and can be reused by a different Google account, so it is only an attribute.

-- The local test voter (DEV_VOTER_LOGIN) keeps its history under a fixed id.
UPDATE voters SET google_sub = 'dev-voter' WHERE google_sub IS NULL AND email = 'dev.voter@example.invalid';
-- Any other row without a sub cannot be matched to a Google account safely. It keeps its votes
-- (and so its history and cooldowns) but can no longer be signed into; it is never merged by email.
UPDATE voters SET google_sub = 'legacy-no-sub:' || id WHERE google_sub IS NULL;

ALTER TABLE voters ALTER COLUMN google_sub SET NOT NULL;
ALTER TABLE voters DROP CONSTRAINT voters_email_key;
CREATE INDEX voters_email ON voters (email);

ALTER TABLE voters
  ADD COLUMN email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN name           text,
  ADD COLUMN picture_url    text,
  ADD COLUMN last_login_at  timestamptz;
-- Rows created by the old flow were only created after Google said the email was verified.
UPDATE voters SET email_verified = true WHERE google_sub NOT LIKE 'legacy-no-sub:%';

-- One pending Google sign-in per row: single use, short-lived, never readable from the browser.
-- The browser holds only the state in a cookie; the PKCE verifier and nonce stay here.
CREATE TABLE oauth_states (
  state_hash bytea PRIMARY KEY,
  nonce      text NOT NULL,
  verifier   text NOT NULL,
  return_to  text NOT NULL,
  expires_at timestamptz NOT NULL
);
