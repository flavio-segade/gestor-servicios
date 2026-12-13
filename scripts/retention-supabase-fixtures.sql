-- Controlled integration fixtures. Run once in the application Supabase project.
-- No real identities, uploaded files, mail or financial operations are involved.
-- The fixture account cannot authenticate: its hash has no known password and
-- registration version 2 requires verification, which is never issued here.
BEGIN;
INSERT INTO gestor_servicios.users (id, email, password_hash, salt, registration_version)
VALUES ('retention-check-8540016', 'retention-check-8540016@example.invalid', repeat('0', 128), 'retention-check-8540016', 2)
ON CONFLICT DO NOTHING;

INSERT INTO gestor_servicios.invoices (id, user_id, payload, created_at)
SELECT 'retention-8540016-' || scenario, 'retention-check-8540016',
  '{"fixture":"retention-8540016","accountReference":"FICTICIA","currency":"ARS","reviewed":false}',
  to_char((now() - age) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM (VALUES
  ('expired-draft', interval '25 hours'),
  ('fresh-draft', interval '10 minutes'),
  ('expired-terminal', interval '91 days'),
  ('preserved-pending', interval '91 days'),
  ('preserved-unknown', interval '91 days'),
  ('preserved-recent-action', interval '91 days')
) AS fixtures(scenario, age)
ON CONFLICT DO NOTHING;

INSERT INTO gestor_servicios.service_actions (id, user_id, invoice_id, confirmation_key, payload, created_at)
SELECT 'retention-action-8540016-' || scenario, 'retention-check-8540016',
  'retention-8540016-' || scenario, 'retention-key-8540016-' || scenario,
  json_build_object('fixture', 'retention-8540016', 'status', status)::text,
  to_char((now() - age) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM (VALUES
  ('expired-terminal', 'prepared', interval '91 days'),
  ('preserved-pending', 'pending', interval '91 days'),
  ('preserved-unknown', 'unknown-test-state', interval '91 days'),
  ('preserved-recent-action', 'prepared', interval '1 hour')
) AS fixtures(scenario, status, age)
ON CONFLICT DO NOTHING;
COMMIT;

SELECT count(*) AS synthetic_invoices, clock_timestamp() AS seeded_at
FROM gestor_servicios.invoices WHERE user_id = 'retention-check-8540016';
