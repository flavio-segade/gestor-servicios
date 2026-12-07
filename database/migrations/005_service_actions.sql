CREATE TABLE IF NOT EXISTS service_actions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  invoice_id TEXT UNIQUE NOT NULL REFERENCES invoices(id),
  confirmation_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, confirmation_key)
);
CREATE INDEX IF NOT EXISTS service_actions_owner ON service_actions(user_id, created_at);
