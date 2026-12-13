-- Keep PO revision numbers increasing when an older or current file is removed.
ALTER TABLE orders ADD COLUMN document_revision integer NOT NULL DEFAULT 0 CHECK (document_revision >= 0);
UPDATE orders o SET document_revision = d.latest
FROM (SELECT order_id, max(version) AS latest FROM documents GROUP BY order_id) d
WHERE d.order_id = o.id;

-- Removing the document and queuing its private file for cleanup commit together.
CREATE TABLE document_file_removals (
  id uuid PRIMARY KEY,
  queued_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_uploaded_document_ids ON audit_events(entity_id) WHERE action = 'uploadDocument';
