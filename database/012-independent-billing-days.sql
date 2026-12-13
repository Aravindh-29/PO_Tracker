ALTER TABLE entries
  DROP CONSTRAINT entries_check,
  DROP CONSTRAINT entries_unbilled_days_check,
  DROP CONSTRAINT entries_po_period_check,
  ADD CONSTRAINT entries_days_nonnegative CHECK (
    worked_days >= 0 AND billed_days >= 0 AND (unbilled_days IS NULL OR unbilled_days >= 0)
  ),
  ADD CONSTRAINT entries_po_period_check CHECK (
    (po_start_date IS NULL AND po_end_date IS NULL)
    OR (po_start_date IS NOT NULL AND po_end_date IS NOT NULL AND po_end_date >= po_start_date)
  );
