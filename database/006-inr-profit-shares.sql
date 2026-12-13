ALTER TABLE orders ADD COLUMN workflow text NOT NULL DEFAULT 'monthly'
  CHECK (workflow IN ('monthly', 'date-range'));
UPDATE orders SET workflow = 'date-range' WHERE currency = 'INR';
DROP INDEX unique_po_number;
ALTER TABLE orders DROP COLUMN currency;
CREATE UNIQUE INDEX unique_po_number ON orders(company_id, workflow, lower(number));

CREATE TABLE company_profit_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  percentage numeric(5,2) NOT NULL CHECK (percentage BETWEEN 0 AND 100),
  position integer NOT NULL CHECK (position > 0)
);
CREATE INDEX company_profit_shares_order ON company_profit_shares(company_id, position, id);

INSERT INTO company_profit_shares(company_id, name, percentage, position)
SELECT c.id, 'Share ' || s.position, s.percentage, s.position
FROM companies c
CROSS JOIN LATERAL unnest(ARRAY[c.share1, c.share2, c.share3]) WITH ORDINALITY AS s(percentage, position);
