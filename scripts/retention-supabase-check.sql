-- Read-only. Run after seeding and again after the application's five-minute sweep.
-- Before the sweep all invoice counts are 1. After it, every passed value is true.
SELECT expected.scenario, expected.expected_invoices,
  count(DISTINCT invoices.id) AS actual_invoices,
  expected.expected_actions, count(DISTINCT actions.id) AS actual_actions,
  count(DISTINCT invoices.id) = expected.expected_invoices
    AND count(DISTINCT actions.id) = expected.expected_actions AS passed
FROM (VALUES
  ('expired-draft', 0, 0), ('fresh-draft', 1, 0),
  ('expired-terminal', 0, 0), ('preserved-pending', 1, 1),
  ('preserved-unknown', 1, 1), ('preserved-recent-action', 1, 1)
) AS expected(scenario, expected_invoices, expected_actions)
LEFT JOIN gestor_servicios.invoices AS invoices
  ON invoices.id = 'retention-8540016-' || expected.scenario
  AND invoices.user_id = 'retention-check-8540016'
LEFT JOIN gestor_servicios.service_actions AS actions
  ON actions.invoice_id = invoices.id AND actions.user_id = 'retention-check-8540016'
GROUP BY expected.scenario, expected.expected_invoices, expected.expected_actions
ORDER BY expected.scenario;
