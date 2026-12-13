CREATE TABLE operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  CHECK (username = lower(username))
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions (expires_at);
CREATE TABLE login_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 1,
  since timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  cost_per_day numeric(12,2) NOT NULL DEFAULT 50 CHECK (cost_per_day >= 0),
  tax_rate numeric(5,2) NOT NULL DEFAULT 30 CHECK (tax_rate BETWEEN 0 AND 100),
  share1 numeric(5,2) NOT NULL DEFAULT 30 CHECK (share1 >= 0),
  share2 numeric(5,2) NOT NULL DEFAULT 40 CHECK (share2 >= 0),
  share3 numeric(5,2) NOT NULL DEFAULT 30 CHECK (share3 >= 0),
  CHECK (share1 + share2 + share3 = 100)
);
CREATE UNIQUE INDEX unique_company_name ON companies (lower(name));
CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  cost_override numeric(12,2) CHECK (cost_override >= 0),
  UNIQUE(id,company_id)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  number text NOT NULL,
  UNIQUE(id,company_id)
);
CREATE UNIQUE INDEX unique_po_number ON orders(company_id,lower(number));
CREATE TABLE assignments (
  order_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  company_id uuid NOT NULL,
  FOREIGN KEY (order_id,company_id) REFERENCES orders(id,company_id),
  FOREIGN KEY (resource_id,company_id) REFERENCES resources(id,company_id),
  PRIMARY KEY(order_id,resource_id)
);
CREATE TABLE entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  rate numeric(12,2) NOT NULL CHECK (rate >= 0),
  worked_days numeric(4,2) NOT NULL CHECK (worked_days BETWEEN 0 AND 31),
  billed_days numeric(4,2) NOT NULL CHECK (billed_days BETWEEN 0 AND worked_days),
  cost_per_day numeric(12,2) NOT NULL CHECK (cost_per_day >= 0),
  tax_rate numeric(5,2) NOT NULL CHECK (tax_rate BETWEEN 0 AND 100),
  expenses numeric(12,2) NOT NULL CHECK (expenses >= 0),
  bonus numeric(12,2) NOT NULL CHECK (bonus >= 0),
  bgv numeric(12,2) NOT NULL CHECK (bgv >= 0),
  remark text NOT NULL DEFAULT '',
  FOREIGN KEY (order_id,resource_id) REFERENCES assignments(order_id,resource_id),
  UNIQUE (order_id,resource_id,month)
);
CREATE INDEX entries_month ON entries(month);
CREATE INDEX entries_resource ON entries(resource_id,month);
CREATE TABLE documents (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  name text NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 20971520),
  version integer NOT NULL CHECK (version >= 1),
  note text NOT NULL DEFAULT '',
  uploaded_by uuid NOT NULL REFERENCES operators(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(order_id,version)
);
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id uuid NOT NULL REFERENCES operators(id),
  action text NOT NULL,
  entity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
