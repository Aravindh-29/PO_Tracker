"use client";

import { useEffect, useId, useRef, useState } from "react";
import { billingRemarkSuggestion, MAX_BILLING_DAYS, money } from "@/domain/finance";
import { resolveBillingCoverage } from "@/domain/billing-coverage";
import type { InrEntry, PurchaseOrder, Workspace } from "@/server/types";
import SelectMenu from "../SelectMenu";
import { BillingCoverageField, Dialog, ErrorBox, Field, FormActions, UnbilledDaysField, useSave, useUnbilledDays, values } from "./shared";

export default function ProjectBillingForm({ order, entry, data, refresh, onClose, focusRemark = false, monthlyOrder = false }: {
  order: PurchaseOrder;
  entry?: InrEntry;
  data: Workspace;
  refresh: () => Promise<void>;
  onClose: () => void;
  focusRemark?: boolean;
  monthlyOrder?: boolean;
}) {
  const id = useRef(entry?.id);
  const people = data.resources.filter((r) => order.resourceIds.includes(r.id) && (!r.archivedAt || r.id === entry?.resourceId));
  const [resourceId, setResource] = useState(entry?.resourceId ?? (people.length === 1 ? people[0].id : ""));
  const [worked, setWorked] = useState(entry ? String(entry.workedDays) : "");
  const [billed, setBilled] = useState(entry ? String(entry.billedDays) : "");
  const unbilled = useUnbilledDays(worked, billed, entry);
  const save = useSave(refresh);
  const heading = useId();
  const terms = order.resourceTerms.find((line) => line.resourceId === resourceId);
  const authorisedDays = order.authorisedDaysByResource[resourceId];
  const otherEntries = data.inrEntries.filter((line) =>
    line.orderId === order.id && line.resourceId === resourceId && line.id !== entry?.id);
  const remarkField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusRemark) remarkField.current?.focus();
  }, [focusRemark]);
  return (
    <Dialog title={entry ? "Edit monthly billing" : "Add monthly billing"} wide onClose={() => { if (!save.busy) onClose(); }}>
      <form className="wp-form" aria-describedby={heading} onSubmit={(event) => {
        const form = values(event);
        if (!people.some((r) => r.id === resourceId)) {
          save.setError("Select the resource for this billing month.");
          return;
        }
        const details = {
          orderId: order.id, resourceId, month: form.get("month"),
          workedDays: Number(worked), billedDays: Number(billed),
          unbilledDays: Number(form.get("unbilledDays")),
          expenses: Number(form.get("expenses")), bonus: Number(form.get("bonus")), bgv: Number(form.get("bgv")),
          remark: form.get("remark"),
        };
        const rate = Number(form.get("rate"));
        void save.save(monthlyOrder && entry ? {
          ...details, action: "saveEntry", id: entry.id,
          rate, costPerDay: Number(form.get("costPerDay")),
        } : {
          ...details, action: "saveProjectBilling", id: id.current ??= crypto.randomUUID(),
          billingCoverage: form.get("billingCoverage") ?? "month",
          edit: !!entry, ...(entry && rate !== entry.rate && { rate }),
        }, onClose);
      }}>
        <p id={heading} className="wp-muted">{[order.number, data.projects.find((project) => project.id === order.projectId)?.name].filter(Boolean).join(" · ")}</p>
        <fieldset className="po-form-lock wp-fieldgrid" disabled={save.busy}>
          <Field label="Resource">
            <SelectMenu label="Resource" disabled={!!entry} value={resourceId} onChange={setResource}
              options={[{ value: "", label: "Select a resource" }, ...people
                .map((r) => ({ value: r.id, label: r.name + (r.archivedAt ? " (archived)" : "") }))]} />
          </Field>
          <Field label="Billing month"><input name="month" type="month" required
            min="1000-01" max="9999-12"
            defaultValue={entry?.month ?? order.poStartDate?.slice(0, 7)} /></Field>
          {entry && !monthlyOrder && <BillingCoverageField name="billingCoverage"
            initial={resolveBillingCoverage(entry, order, otherEntries.length + 1).basis} />}
          <Field label="Worked days"><input type="number" required min="0" max={MAX_BILLING_DAYS} step="0.01"
            value={worked} onChange={(event) => setWorked(event.target.value)} /></Field>
          <Field label="Billed days"><input type="number" required min="0" max={MAX_BILLING_DAYS} step="0.01"
            value={billed} onChange={(event) => setBilled(event.target.value)} /></Field>
          <UnbilledDaysField {...unbilled} />
          {entry ? (
            <Field label="Billing rate / day (₹)"><input name="rate" type="number" required step="0.01" min="0"
              max="9999999999.99" defaultValue={entry.rate} /></Field>
          ) : (
            <Field label="Billing rate / day"><input readOnly className="inr-calculated"
              value={terms ? money(terms.billingRate) : ""} /></Field>
          )}
          {monthlyOrder && entry ? (
            <Field label="Resource cost / day (₹)"><input name="costPerDay" type="number" required step="0.01" min="0"
              max="9999999999.99" defaultValue={entry.costPerDay} /></Field>
          ) : (
            <Field label="Authorised days on PO"><input readOnly className="inr-calculated"
              value={authorisedDays ?? "—"} /></Field>
          )}
          {([["expenses", "Expenses (₹)"], ["bonus", "One-time bonus (₹)"], ["bgv", "BGV amount (₹)"]] as const)
            .map(([key, label]) => <Field key={key} label={label}><input name={key} type="number" step="0.01" min="0"
              max="9999999999.99" defaultValue={entry?.[key] ?? 0} /></Field>)}
          <Field label="Remark" wide><textarea ref={remarkField} name="remark" rows={3} maxLength={2000}
            defaultValue={entry?.remark}
            placeholder={billingRemarkSuggestion(
              authorisedDays,
              Number(worked) + otherEntries.reduce((sum, line) => sum + line.workedDays, 0),
              Number(billed) + otherEntries.reduce((sum, line) => sum + line.billedDays, 0),
              Number(unbilled.value),
            )} /></Field>
        </fieldset>
        <ErrorBox error={save.error} />
        <FormActions busy={save.busy} onClose={onClose} label={entry ? "Save changes" : "Save billing entry"} />
      </form>
    </Dialog>
  );
}
