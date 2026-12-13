ALTER TABLE assignments
  ADD COLUMN authorised_days numeric(9,2) CHECK (authorised_days >= 0);
