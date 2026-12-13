-- Historical orders can predate timestamp tracking. Set the default only after
-- adding the column so migration time is never mistaken for creation time.
ALTER TABLE orders ADD COLUMN created_at timestamptz;
ALTER TABLE orders ALTER COLUMN created_at SET DEFAULT now();
