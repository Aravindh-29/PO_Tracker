ALTER TABLE entries ADD COLUMN billing_coverage text
  CHECK (billing_coverage IN ('month', 'po'));
