ALTER TABLE companies ADD COLUMN location text NOT NULL DEFAULT ''
  CHECK (length(location) <= 160);
