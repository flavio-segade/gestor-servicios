CREATE TABLE saved_services (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  service TEXT NOT NULL,
  company_id TEXT NOT NULL,
  other_company TEXT,
  account_reference TEXT
);
CREATE INDEX saved_services_user ON saved_services(user_id);
