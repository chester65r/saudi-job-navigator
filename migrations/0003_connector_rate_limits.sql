CREATE TABLE IF NOT EXISTS connector_rate_limits (
  user_id TEXT NOT NULL,
  connector TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (user_id, connector)
);

CREATE INDEX IF NOT EXISTS idx_connector_rate_limits_window
  ON connector_rate_limits (window_started_at);
