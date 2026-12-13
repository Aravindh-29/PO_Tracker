ALTER TABLE entries
  ADD COLUMN po_start_date date,
  ADD COLUMN po_end_date date,
  DROP CONSTRAINT entries_worked_days_check,
  DROP CONSTRAINT entries_order_id_resource_id_month_key,
  ALTER COLUMN worked_days TYPE numeric(9,2),
  ALTER COLUMN billed_days TYPE numeric(9,2),
  ADD CONSTRAINT entries_po_period_check CHECK (
    worked_days >= 0 AND (
      (po_start_date IS NULL AND po_end_date IS NULL AND worked_days <= 31)
      OR
      (po_start_date IS NOT NULL AND po_end_date IS NOT NULL
       AND po_end_date >= po_start_date
       AND worked_days <= po_end_date - po_start_date + 1)
    )
  );

CREATE UNIQUE INDEX entries_unique_month ON entries(order_id,resource_id,month)
  WHERE po_start_date IS NULL;
CREATE UNIQUE INDEX entries_unique_po_period ON entries(order_id,resource_id,po_start_date,po_end_date)
  WHERE po_start_date IS NOT NULL;
