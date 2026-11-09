CREATE TABLE IF NOT EXISTS dinex_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('superadmin','admin','manager','staff')),
  password_hash text NOT NULL,
  auth_version integer NOT NULL DEFAULT 1,
  active boolean NOT NULL DEFAULT true,
  permissions text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dinex_users_username_lowercase CHECK (username = lower(username)),
  CONSTRAINT dinex_users_username_unique UNIQUE(username)
);
CREATE TABLE IF NOT EXISTS dinex_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE CASCADE,
  auth_version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_sessions_user_id_idx ON dinex_sessions(user_id);
CREATE INDEX IF NOT EXISTS dinex_sessions_expiry_idx ON dinex_sessions(expires_at);
