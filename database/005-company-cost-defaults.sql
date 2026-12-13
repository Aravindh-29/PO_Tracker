ALTER TABLE companies
  ADD COLUMN inr_cost_per_day numeric(12,2) NOT NULL DEFAULT 0 CHECK (inr_cost_per_day >= 0);

ALTER TABLE resources
  ADD COLUMN inr_cost_override numeric(12,2) CHECK (inr_cost_override >= 0);
