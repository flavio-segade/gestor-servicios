CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS consultations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), line_label TEXT NOT NULL,
  created_at TEXT NOT NULL, information TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consultations_owner ON consultations(user_id, created_at);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS demo_payments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), invoice_id TEXT UNIQUE NOT NULL REFERENCES invoices(id),
  confirmation_key TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id, confirmation_key)
);
