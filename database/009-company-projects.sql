CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  UNIQUE (id, company_id)
);
CREATE UNIQUE INDEX project_company_name ON projects (company_id, lower(name));

CREATE TABLE resource_projects (
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  daily_cost numeric(12,2) NOT NULL CHECK (daily_cost >= 0),
  PRIMARY KEY (resource_id, project_id)
);
CREATE INDEX resource_projects_project ON resource_projects(project_id);

ALTER TABLE orders
  ADD COLUMN project_id uuid,
  ADD COLUMN po_start_date date,
  ADD COLUMN po_end_date date,
  ADD FOREIGN KEY (project_id, company_id) REFERENCES projects(id, company_id),
  ADD CHECK (
    (project_id IS NULL AND po_start_date IS NULL AND po_end_date IS NULL)
    OR (project_id IS NOT NULL AND workflow = 'date-range'
        AND po_start_date IS NOT NULL AND po_end_date IS NOT NULL AND po_end_date >= po_start_date)
  );
CREATE INDEX orders_project ON orders(project_id);

ALTER TABLE assignments
  DROP CONSTRAINT assignments_resource_id_company_id_fkey,
  ADD FOREIGN KEY (resource_id) REFERENCES resources(id),
  ADD COLUMN billing_rate numeric(12,2) CHECK (billing_rate >= 0),
  ADD COLUMN daily_cost numeric(12,2) CHECK (daily_cost >= 0),
  ADD CHECK ((billing_rate IS NULL) = (daily_cost IS NULL));
CREATE INDEX assignments_resource ON assignments(resource_id);
