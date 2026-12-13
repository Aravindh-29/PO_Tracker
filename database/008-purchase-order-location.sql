ALTER TABLE orders ADD COLUMN location text
  CHECK (length(location) <= 160);
