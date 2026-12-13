ALTER TABLE orders ADD COLUMN currency text NOT NULL DEFAULT 'SGD'
  CHECK (currency IN ('SGD', 'INR'));

DROP INDEX unique_po_number;
CREATE UNIQUE INDEX unique_po_number ON orders(company_id, currency, lower(number));
