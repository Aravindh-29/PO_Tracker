-- Keep a PO line identifiable when the assigned resource changes.
ALTER TABLE assignments
  ADD COLUMN assignment_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  DROP CONSTRAINT assignments_order_id_company_id_fkey,
  ADD FOREIGN KEY (order_id, company_id) REFERENCES orders(id, company_id) ON UPDATE CASCADE,
  ALTER CONSTRAINT assignments_resource_id_fkey DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE entries
  DROP CONSTRAINT entries_order_id_resource_id_fkey,
  ADD FOREIGN KEY (order_id, resource_id) REFERENCES assignments(order_id, resource_id) ON UPDATE CASCADE;
