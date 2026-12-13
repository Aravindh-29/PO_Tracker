ALTER TABLE entries
  ADD COLUMN unbilled_days numeric(9,2),
  ADD CONSTRAINT entries_unbilled_days_check CHECK (
    unbilled_days IS NULL OR unbilled_days BETWEEN 0 AND worked_days - billed_days
  ),
  DROP CONSTRAINT entries_po_period_check,
  ADD CONSTRAINT entries_po_period_check CHECK (
    worked_days >= 0 AND (
      (po_start_date IS NULL AND po_end_date IS NULL AND worked_days <= 31)
      OR
      (po_start_date IS NOT NULL AND po_end_date IS NOT NULL
       AND po_end_date >= po_start_date
       AND worked_days - coalesce(unbilled_days, 0) <= po_end_date - po_start_date + 1)
    )
  );
