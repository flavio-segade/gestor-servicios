ALTER TABLE demo_payments ADD COLUMN status TEXT NOT NULL DEFAULT 'simulated_succeeded';
ALTER TABLE demo_payments ADD COLUMN reason TEXT NOT NULL DEFAULT 'Simulación registrada. No se movió dinero ni se acreditó un pago real.';
ALTER TABLE demo_payments ADD COLUMN outcome_code TEXT NOT NULL DEFAULT 'DEMO_APPROVED';
ALTER TABLE demo_payments ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'demo-wallet';
ALTER TABLE demo_payments ADD COLUMN scenario TEXT NOT NULL DEFAULT 'success';
