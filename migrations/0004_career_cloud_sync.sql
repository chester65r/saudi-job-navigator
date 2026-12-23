-- Complete per-account cloud sync: application details, deletions, and profile.
ALTER TABLE career_applications
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS posted TEXT NOT NULL DEFAULT '',
  -- A deleted row keeps only its id and owner, so another device cannot
  -- re-upload it. Its content is erased when this is set.
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS career_profiles (
  user_id TEXT PRIMARY KEY,
  profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Hosted Postgres may expose public tables over a REST API. The app connects as
-- the table owner, which bypasses RLS; every other role is denied by default.
ALTER TABLE career_profiles ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE
  api_role TEXT;
BEGIN
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE career_profiles FROM %I', api_role);
  END LOOP;
END
$$;
