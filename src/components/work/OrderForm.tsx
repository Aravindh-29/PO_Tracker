"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import SelectMenu from "../SelectMenu";
import type { PageProps } from "./shared";
import { Dialog, ErrorBox, Field } from "./shared";
import { DocumentPicker, useDocumentQueue } from "./DocumentUpload";
import { OrderAttachments } from "./OrderAttachments";

export type DirectoryFormProps = Pick<PageProps, "data" | "refresh"> & {
  id?: string;
  initialCompanyId?: string;
  initialResourceId?: string;
  onClose: () => void;
  onSaved?: (id?: string) => void;
};

export function OrderForm({
  data,
  refresh,
  id,
  initialCompanyId,
  initialResourceId,
  onClose,
  onSaved,
}: DirectoryFormProps) {
  const original = data.orders.find((o) => o.id === id);
  const initialResource = data.resources.find(
    (r) => r.id === initialResourceId && !r.archivedAt,
  );
  const [companyId, setCompany] = useState(
    original?.companyId ??
      initialCompanyId ??
      initialResource?.companyId ??
      data.companies[0]?.id ??
      "",
  );
  const [assigned, setAssigned] = useState<string[]>(
    original?.resourceIds ??
      (initialResource?.companyId === companyId ? [initialResource.id] : []),
  );
  const [number, setNumber] = useState(original?.number ?? "");
  const [savedId, setSavedId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const formId = useId();
  const queue = useDocumentQueue();
  const people = data.resources.filter((r) => r.companyId === companyId &&
    (!r.archivedAt || original?.resourceIds.includes(r.id)));
  const hasArchivedAssignment = people.some((r) => r.archivedAt);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending.current || queue.validation) return;
    pending.current = true;
    setBusy(true);
    setError("");
    let committedId = savedId;
    try {
      if (!committedId) {
        const response = await fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "saveOrder",
            id,
            number: number.trim(),
            companyId,
            resourceIds: assigned,
          }),
        });
        const body = await response.json();
        if (!response.ok || !body.id)
          throw new Error(body.error || "Unable to save this purchase order.");
        committedId = body.id;
        setSavedId(committedId);
      }
      const failed = await queue.upload(committedId);
      await refresh();
      if (failed.length) {
        setError(
          "The purchase order is saved. Retry the files marked with errors, or remove them and finish.",
        );
        return;
      }
      onSaved?.(committedId);
      onClose();
    } catch (cause) {
      setError(
        (committedId ? "The purchase order is saved. " : "") +
          (cause instanceof Error ? cause.message : "Could not finish saving."),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const close = () => {
    if (pending.current) return;
    if (savedId) onSaved?.(savedId);
    onClose();
  };
  const existingFilesId = savedId || id;
  return (
    <Dialog
      title={id ? "Edit purchase order" : "New purchase order"}
      onClose={close}
      wide
    >
      <form id={formId} onSubmit={submit}>
        <fieldset className="po-form-lock" disabled={busy || !!savedId}>
          <div className="wp-fieldgrid">
            <Field label="PO number">
              <input
                autoComplete="off"
                name="number"
                required
                maxLength={160}
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                placeholder="e.g. PO-2026-0012"
              />
            </Field>
            <Field label="Company">
              <SelectMenu
                label="Company"
                required
                disabled={busy || !!savedId || hasArchivedAssignment}
                value={companyId}
                onChange={(id) => {
                  setCompany(id);
                  setAssigned([]);
                }}
                options={
                  data.companies.length
                    ? data.companies.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))
                    : [{ value: "", label: "Create a company first" }]
                }
              />
            </Field>
            <fieldset className="wp-checks">
              <legend>Assigned resources</legend>
              {people.map((r) => (
                <label key={r.id}>
                  <input
                    type="checkbox"
                    checked={assigned.includes(r.id)}
                    disabled={!!r.archivedAt}
                    onChange={(e) =>
                      setAssigned(
                        e.target.checked
                          ? [...assigned, r.id]
                          : assigned.filter((x) => x !== r.id),
                      )
                    }
                  />
                  {r.name}{r.archivedAt && " (archived)"}
                </label>
              ))}
              {!people.length && (
                <p>Resources can be assigned after this order is created.</p>
              )}
            </fieldset>
          </div>
        </fieldset>
        <div className="po-form-docs">
          <DocumentPicker
            queue={queue}
            busy={busy}
            caption={
              assigned.length
                ? "Files are shared with " +
                  assigned.length +
                  " assigned " +
                  (assigned.length === 1 ? "resource." : "resources.")
                : "Files are stored with this purchase order."
            }
          />
        </div>
      </form>
      {existingFilesId &&
        data.documents.some((d) => d.orderId === existingFilesId) && (
          <div className="po-form-docs">
            <OrderAttachments
              data={data}
              orderId={existingFilesId}
              refresh={refresh}
              allowUpload={false}
            />
          </div>
        )}
      <ErrorBox error={error} />
      <footer className="wp-formactions">
        <button
          type="button"
          className="wp-btn"
          disabled={busy}
          onClick={close}
        >
          {savedId ? "Close" : "Cancel"}
        </button>
        <button
          form={formId}
          type="submit"
          className="wp-btn primary"
          disabled={busy || !!queue.validation}
        >
          {busy
            ? "Saving…"
            : savedId
              ? queue.files.some((f) => f.state !== "uploaded")
                ? "Retry remaining files"
                : "Finish"
              : id
                ? "Save changes"
                : "Create purchase order"}
        </button>
      </footer>
    </Dialog>
  );
}
