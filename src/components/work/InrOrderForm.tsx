"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import type { InrEntry, PurchaseOrder, Workspace } from "@/server/types";
import { billingRemarkSuggestion, MAX_BILLING_DAYS } from "@/domain/finance";
import { poPeriodDays } from "@/domain/po-period";
import SelectMenu from "../SelectMenu";
import { DocumentPicker, useDocumentQueue } from "./DocumentUpload";
import { OrderAttachments } from "./OrderAttachments";
import { Dialog, ErrorBox, Field, monthLabel, UnbilledDaysField, useUnbilledDays } from "./shared";
import "./inr-orders.css";

const amountFields = [
  ["rate", "Billing rate / day (₹)"],
  ["expenses", "Expenses (₹)"],
  ["bonus", "One-time bonus (₹)"],
  ["bgv", "BGV amount (₹)"],
] as const;

export default function InrOrderForm({
  data,
  order,
  entry,
  refresh,
  onClose,
  onSaved,
  focusRemark = false,
  asDialog = false,
}: {
  data: Workspace;
  order?: PurchaseOrder;
  entry?: InrEntry;
  refresh: () => Promise<void>;
  onClose: () => void;
  onSaved: (id: string) => void;
  focusRemark?: boolean;
  asDialog?: boolean;
}) {
  const assignedResource = order?.resourceIds[0];
  const archivedEntry = !!entry && data.resources.some((r) => r.id === entry.resourceId && r.archivedAt);
  const resourceLocked = !!order && (entry
    ? archivedEntry || data.inrEntries.some((other) => other.orderId === order.id && other.id !== entry.id)
    : !!assignedResource);
  const [companyId, setCompany] = useState(order?.companyId ?? "");
  const [location, setLocation] = useState<string | null>(order?.location ?? null);
  const [projectId, setProject] = useState(order?.projectId ?? "");
  const [resourceId, setResource] = useState(entry?.resourceId ?? assignedResource ?? "");
  const [startDate, setStartDate] = useState(entry?.poStartDate ?? "");
  const [endDate, setEndDate] = useState(entry?.poEndDate ?? "");
  const authorisedDays = poPeriodDays(startDate, endDate);
  const [workedDays, setWorkedDays] = useState(
    entry ? String(entry.workedDays) : "",
  );
  const [billedDays, setBilledDays] = useState(
    entry ? String(entry.billedDays) : "",
  );
  const unbilled = useUnbilledDays(workedDays, billedDays, entry);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const ids = useRef<{ orderId: string; entryId: string } | null>(null);
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const remark = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusRemark) remark.current?.focus();
    else heading.current?.focus({ preventScroll: true });
  }, [focusRemark]);
  const queue = useDocumentQueue();
  const people = data.resources.filter((r) => r.id === entry?.resourceId || (r.companyId === companyId && !r.archivedAt));
  const company = data.companies.find((c) => c.id === companyId);
  const projects = data.projects.filter((project) => project.companyId === companyId);
  const resourceName = people.find((person) => person.id === resourceId)?.name;

  function finish() {
    if (ids.current) onSaved(ids.current.orderId);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (pending.current || queue.validation) return;
    const form = new FormData(event.currentTarget);
    ids.current ??= {
      orderId: order?.id ?? crypto.randomUUID(),
      entryId: entry?.id ?? crypto.randomUUID(),
    };
    const identity = ids.current;
    pending.current = true;
    setBusy(true);
    setError("");
    let committed = saved;
    try {
      if (!committed) {
        const numbers = Object.fromEntries(
          amountFields.map(([key]) => [key, Number(form.get(key))]),
        );
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "saveInrOrder",
            ...identity,
            edit: !!entry,
            location: !order || entry ? location ?? undefined : undefined,
            ...(entry && projectId !== (order?.projectId ?? "") && { projectId: projectId || null }),
            resourceId,
            poStartDate: startDate,
            poEndDate: endDate,
            remark: form.get("remark"),
            workedDays: Number(workedDays),
            billedDays: Number(billedDays),
            unbilledDays: Number(form.get("unbilledDays")),
            authorisedDays,
            ...numbers,
            ...(!order && {
              create: { companyId, number: form.get("number") },
            }),
          }),
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(result.error || "Could not save the purchase order.");
        committed = true;
        setSaved(true);
      }
      const failures = await queue.upload(identity.orderId);
      await refresh();
      if (failures.length) {
        setError(
          "Purchase order details are saved. Retry the remaining files or remove them to finish.",
        );
        return;
      }
      finish();
    } catch (cause) {
      setError(
        (committed ? "Purchase order details are saved. " : "") +
          (cause instanceof Error ? cause.message : "Could not finish saving."),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function close() {
    if (pending.current) return;
    if (saved) finish();
    else onClose();
  }

  const title = entry
    ? "Edit resource entry"
    : order
      ? assignedResource ? "Add billing period" : "Add resource"
      : "New purchase order";

  const form = (
      <form
        aria-labelledby={asDialog ? undefined : headingId}
        aria-label={asDialog ? title : undefined}
        className="inr-order-form"
        onSubmit={submit}
      >
        <fieldset className="po-form-lock" disabled={busy || saved}>
          <section>
            <h2>PO details</h2>
            <div className="wp-fieldgrid inr-form-grid inr-grid-four">
              <Field label="PO number">
                <input
                  name="number"
                  required
                  autoComplete="off"
                  maxLength={160}
                  defaultValue={order?.number}
                  readOnly={!!order}
                  placeholder="e.g. PO-2026-0012"
                />
              </Field>
              <Field label="Company">
                {order ? (
                  <input value={company?.name ?? ""} readOnly />
                ) : (
                  <SelectMenu
                    label="Company"
                    required
                    disabled={busy || saved}
                    value={companyId}
                    options={[
                      { value: "", label: "Select a company", disabled: true },
                      ...data.companies.map((c) => ({
                        value: c.id,
                        label: c.name,
                      })),
                    ]}
                    onChange={(id) => {
                      setCompany(id);
                      setResource("");
                    }}
                  />
                )}
              </Field>
              {entry && (
                <Field label="Project">
                  <SelectMenu
                    label="Project"
                    disabled={busy || saved}
                    value={projectId}
                    onChange={setProject}
                    options={[
                      { value: "", label: "No project" },
                      ...projects.map((project) => ({ value: project.id, label: project.name })),
                    ]}
                  />
                </Field>
              )}
              <Field label="Resource">
                {resourceLocked ? (
                  <input value={archivedEntry ? resourceName + " (archived)" : resourceName ?? ""} readOnly />
                ) : <SelectMenu
                  label="Resource"
                  required
                  disabled={busy || saved || !people.length}
                  value={resourceId}
                  options={[
                    {
                      value: "",
                      label: !companyId
                        ? "Select a company first"
                        : people.length
                          ? "Select a resource"
                          : "No resources in this company",
                      disabled: true,
                    },
                    ...people.map((r) => ({ value: r.id, label: r.name })),
                  ]}
                  onChange={setResource}
                />}
              </Field>
              <Field label="Location">
                <input
                  name="location"
                  maxLength={160}
                  value={location ?? company?.location ?? ""}
                  onChange={(event) => setLocation(event.target.value)}
                  readOnly={!!order && !entry}
                  placeholder="e.g. Bengaluru, India"
                />
              </Field>
            </div>
          </section>
          <section>
            <h2>PO period</h2>
            <div className="wp-fieldgrid inr-form-grid">
              <Field label="PO start date">
                <input
                  type="date"
                  name="poStartDate"
                  required
                  min="1000-01-01"
                  max="9999-12-31"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                />
              </Field>
              <Field label="PO end date">
                <input
                  type="date"
                  name="poEndDate"
                  required
                  min={startDate || "1000-01-01"}
                  max="9999-12-31"
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                />
              </Field>
              {entry && !entry.poStartDate && (
                <div className="wp-field wide wp-muted">
                  Previously recorded for {monthLabel(entry.month)}. Enter the
                  dates from the PO.
                </div>
              )}
            </div>
          </section>
          <section>
            <h2>Billing days</h2>
            <div className="wp-fieldgrid inr-form-grid inr-grid-four">
              <Field label="Authorised days">
                <input className="inr-calculated" value={authorisedDays ?? ""} readOnly
                  title="Calendar days including the PO start and end dates" />
              </Field>
              <Field label="Worked days">
                <input
                  type="number"
                  name="workedDays"
                  required
                  min="0"
                  max={MAX_BILLING_DAYS}
                  step="0.01"
                  value={workedDays}
                  onChange={(event) => setWorkedDays(event.target.value)}
                />
              </Field>
              <Field label="Billed days">
                <input
                  type="number"
                  name="billedDays"
                  required
                  min="0"
                  max={MAX_BILLING_DAYS}
                  step="0.01"
                  value={billedDays}
                  onChange={(event) => setBilledDays(event.target.value)}
                />
              </Field>
              <UnbilledDaysField {...unbilled} />
            </div>
          </section>
          <section>
            <h2>Rates and expenses (INR)</h2>
            <div className="wp-fieldgrid inr-form-grid">
              {amountFields.map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    required
                    type="number"
                    name={key}
                    min="0"
                    max="9999999999.99"
                    step="0.01"
                    defaultValue={
                      entry?.[key] ??
                      (key === "expenses" || key === "bonus" || key === "bgv"
                        ? 0
                        : "")
                    }
                  />
                </Field>
              ))}
            </div>
          </section>
          <section>
            <h2>Remarks</h2>
            <div className="wp-fieldgrid inr-form-grid">
              <Field label="Remark" wide>
                <textarea
                  ref={remark}
                  name="remark"
                  rows={2}
                  maxLength={2000}
                  defaultValue={entry?.remark}
                  placeholder={billingRemarkSuggestion(
                    authorisedDays, Number(workedDays),
                    Number(billedDays), Number(unbilled.value),
                  )}
                />
              </Field>
            </div>
          </section>
        </fieldset>
        <section>
          <h2>PO documents</h2>
          {order &&
            data.inrDocuments.some(
              (document) => document.orderId === order.id,
            ) && (
              <div className="inr-form-attachments" inert={busy}>
                <OrderAttachments
                  orderId={order.id}
                  refresh={refresh}
                  embedded
                  data={{
                    ...data,
                    orders: data.inrOrders,
                    documents: data.inrDocuments,
                  }}
                />
              </div>
            )}
          <div className="inr-form-grid">
            <DocumentPicker
              queue={queue}
              busy={busy}
              caption="Files are stored with the PO and shared by its resource entries."
            />
          </div>
        </section>
        <ErrorBox error={error} />
        <footer className="wp-formactions">
          <button
            type="button"
            className="wp-btn"
            onClick={close}
            disabled={busy}
          >
            {saved ? "Close" : "Cancel"}
          </button>
          <button
            className="wp-btn primary"
            type="submit"
            disabled={busy || !resourceId || !!queue.validation}
          >
            {busy
              ? "Saving…"
              : saved
                ? queue.files.some((file) => file.state !== "uploaded")
                  ? "Retry remaining files"
                  : "Finish"
                : entry
                  ? "Save changes"
                  : order
                    ? "Add entry"
                    : "Create purchase order"}
          </button>
        </footer>
      </form>
  );
  if (asDialog) return <Dialog title={title} onClose={close} wide>{form}</Dialog>;
  return <div className="inr-order-page">
    <header className="wp-heading">
      <div>
        <button className="inr-order-back" type="button" onClick={close} disabled={busy}>
          <ArrowLeft size={16} aria-hidden="true" />{" "}
          {order ? "Back to purchase order" : "Back to purchase orders"}
        </button>
        <h1 ref={heading} id={headingId} tabIndex={-1}>{title}</h1>
      </div>
    </header>
    {form}
  </div>;
}
