CREATE INDEX IF NOT EXISTS invoices_retention ON invoices(created_at);
CREATE INDEX IF NOT EXISTS consultations_retention ON consultations(created_at);
