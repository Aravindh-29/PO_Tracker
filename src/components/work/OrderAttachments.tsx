"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Eye, FileText, Trash2, Upload } from "lucide-react";
import { formatSize } from "@/domain/document-format";
import SelectMenu from "../SelectMenu";
import type { DocumentMeta, Workspace } from "../../server/types";
import { Dialog, Empty, ErrorBox, Field, Panel } from "./shared";
import { DocumentPicker, useDocumentQueue } from "./DocumentUpload";
import ProtectedDelete from "./ProtectedDelete";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";

const stamp = (date: string) =>
  new Intl.DateTimeFormat("en-SG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Singapore",
  }).format(new Date(date));
const documentUrl = (id: string) => "/api/documents/" + encodeURIComponent(id);
const previewUrl = (id: string) => `/documents/${encodeURIComponent(id)}/preview`;
type AttachmentData = Pick<
  Workspace,
  "companies" | "resources" | "orders" | "documents"
>;

function UploadDialog({
  data,
  orderId,
  refresh,
  onClose,
}: {
  data: AttachmentData;
  orderId: string;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [started, setStarted] = useState(false);
  const working = useRef(false);
  const queue = useDocumentQueue();
  const order = data.orders.find((o) => o.id === orderId);
  const company = data.companies.find((c) => c.id === order?.companyId);
  const people = data.resources.filter((r) =>
    order?.resourceIds.includes(r.id),
  );
  async function submit() {
    if (working.current || !orderId || !queue.files.length) return;
    working.current = true;
    setBusy(true);
    setError("");
    setStarted(true);
    try {
      const failures = await queue.upload(orderId, note);
      await refresh();
      if (failures.length)
        setError(
          "Some files could not be uploaded. Retry the remaining files or remove them.",
        );
      else onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not refresh the document list.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Upload PO documents"
      onClose={() => {
        if (!working.current) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="wp-fieldgrid">
          <Field label="Company" wide>
            <SelectMenu
              label="Company"
              disabled
              value={company?.id ?? ""}
              onChange={() => {}}
              options={company ? [{ value: company.id, label: company.name }] : []}
            />
          </Field>
          <Field label="Purchase order" wide>
            <SelectMenu
              label="Purchase order"
              disabled
              value={orderId}
              onChange={() => {}}
              options={order ? [{ value: order.id, label: order.number }] : []}
            />
          </Field>
          <div className="wp-field wide">
            <DocumentPicker
              queue={queue}
              busy={busy}
              caption={
                people.length
                  ? "Shared with " + people.map((r) => r.name).join(", ")
                  : "Stored against this purchase order."
              }
            />
          </div>
          <Field label="Revision note" wide>
            <textarea
              rows={2}
              maxLength={2000}
              value={note}
              disabled={busy || started}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
        <ErrorBox error={error} />
        <footer className="wp-formactions">
          <button
            type="button"
            className="wp-btn"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </button>
          <button
            className="wp-btn primary"
            disabled={
              busy || !orderId || !queue.files.length || !!queue.validation
            }
          >
            {busy ? "Uploading…" : started ? "Continue" : "Upload documents"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export function OrderAttachments({
  data,
  orderId,
  refresh,
  allowUpload = true,
  embedded = false,
}: {
  data: AttachmentData;
  orderId: string;
  refresh: () => Promise<void>;
  allowUpload?: boolean;
  embedded?: boolean;
}) {
  const [upload, setUpload] = useState(false);
  const [deleting, setDeleting] = useState<DocumentMeta | null>(null);
  const order = data.orders.find((o) => o.id === orderId);
  const docs = data.documents
    .filter((d) => d.orderId === orderId)
    .sort((a, b) => b.version - a.version);
  const page = usePagedRows(docs.length, orderId);
  if (!order) return null;
  const files = docs.length ? (
    <><ScrollRegion key={page.index} ref={page.scrollRef} label={order.number + " documents"}><ul className="po-attachment-list">
    {docs.slice(page.start, page.end).map((d) => (
        <li key={d.id}>
          <span className="wp-avatar light">
            <FileText size={20} />
          </span>
          <div className="po-attachment-name">
            <a
              href={previewUrl(d.id)}
              target="_blank"
              rel="noopener noreferrer"
              title="Preview in a new tab"
            >
              {d.name}
            </a>
            <small>
              Version {d.version} · {formatSize(d.size)} · {stamp(d.uploadedAt)}{" "}
              · {d.uploadedBy}
            </small>
            {d.note && <p>{d.note}</p>}
          </div>
          <div className="po-file-actions">
            <a
              className="wp-icon"
              href={previewUrl(d.id)}
              target="_blank"
              rel="noopener noreferrer"
              title="Preview in a new tab"
              aria-label={"Preview " + d.name}
            >
              <Eye size={16} />
            </a>
            <a
              className="wp-icon"
              title={"Download " + d.name}
              aria-label={"Download " + d.name}
              href={documentUrl(d.id) + "?download=1"}
            >
              <Download size={16} />
            </a>
            <button
              type="button"
              className="wp-icon po-remove"
              title={"Delete " + d.name}
              aria-label={"Delete " + d.name}
              onClick={() => setDeleting(d)}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </li>
      ))}
    </ul></ScrollRegion><TablePager page={page} label={order.number + " documents"} /></>
  ) : (
    <Empty title="No documents attached" />
  );
  const dialogs = (
    <>
      {upload && (
        <UploadDialog
          data={data}
          refresh={refresh}
          orderId={orderId}
          onClose={() => setUpload(false)}
        />
      )}
      {deleting && (
        <ProtectedDelete
          action="deleteDocument"
          id={deleting.id}
          label={deleting.name}
          description={
            "This removes version " +
            deleting.version +
            " from " +
            order.number +
            " and every resource assigned to that PO."
          }
          refresh={refresh}
          onClose={() => setDeleting(null)}
          onDeleted={() => setDeleting(null)}
        />
      )}
    </>
  );
  return embedded ? (
    <>
      {files}
      {deleting && createPortal(dialogs, document.body)}
    </>
  ) : (
    <>
      <Panel
        title="PO documents"
        aside={
          allowUpload ? (
            <button
              type="button"
              className="wp-btn"
              onClick={() => setUpload(true)}
            >
              <Upload size={15} /> Upload documents
            </button>
          ) : (
            <span className="wp-count">{docs.length}</span>
          )
        }
      >
        {files}
      </Panel>
      {dialogs}
    </>
  );
}
