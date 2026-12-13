ALTER TABLE orders
  DROP CONSTRAINT orders_check,
  ADD CONSTRAINT orders_project_period_check CHECK (
    (workflow = 'date-range' OR project_id IS NULL)
    AND (
      (po_start_date IS NULL AND po_end_date IS NULL)
      OR (project_id IS NOT NULL AND po_start_date IS NOT NULL
          AND po_end_date IS NOT NULL AND po_end_date >= po_start_date)
    )
  );
