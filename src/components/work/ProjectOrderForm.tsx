"use client";

import { useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ArrowLeft, FolderKanban, X } from "lucide-react";
import { billingRemarkSuggestion, MAX_BILLING_DAYS } from "@/domain/finance";
import { poPeriodDays } from "@/domain/po-period";
import { resolveBillingCoverage, type BillingCoverage } from "@/domain/billing-coverage";
import type { InrEntry, PurchaseOrder, Workspace } from "@/server/types";
import SelectMenu from "../SelectMenu";
import { DocumentPicker, useDocumentQueue } from "./DocumentUpload";
import { OrderAttachments } from "./OrderAttachments";
import { BillingCoverageField, ErrorBox, Field, FormActions, UnbilledDaysField, useUnbilledDays } from "./shared";

const billingAmounts = [["expenses", "Expenses (₹)"], ["bonus", "One-time bonus (₹)"], ["bgv", "BGV amount (₹)"]] as const;
const resourceHues = [265, 174, 215, 32, 326, 135];

type AssignmentDraft = {
  key: string;
  colorIndex: number;
  previousResourceId?: string;
  resourceId: string;
};

function ProjectOrderBillingFields({ resourceId, resourceName, colorIndex, archived, editing, defaultDays, billingRate, startDate, entry, initialCoverage, multipleMonths, missingMonth }: {
  resourceId?: string;
  resourceName?: string;
  colorIndex: number;
  archived?: boolean;
  editing: boolean;
  defaultDays?: number;
  billingRate?: number;
  startDate: string;
  entry?: InrEntry;
  initialCoverage: BillingCoverage;
  multipleMonths: boolean;
  missingMonth?: boolean;
}) {
  const [daysOverride, setDaysOverride] = useState<string>();
  const authorisedDays = daysOverride ?? defaultDays ?? "";
  const [worked, setWorked] = useState(entry ? String(entry.workedDays) : "");
  const [billed, setBilled] = useState(entry ? String(entry.billedDays) : "");
  const [month, setMonth] = useState<string>();
  const unbilled = useUnbilledDays(worked, billed, entry);
  const startMonth = startDate.slice(0, 7);
  const billingMonth = month ?? entry?.month ?? startMonth;
  const name = (field: string) => `${field}-${resourceId}`;
  const hue = (resourceHues[colorIndex % resourceHues.length] + 17 * Math.floor(colorIndex / resourceHues.length)) % 360;
  const ribbonStyle = resourceName ? { "--resource-hue": hue } as CSSProperties : undefined;
  const nameBadge = resourceName && <span className="inr-billing-resource">{resourceName}</span>;
  const canBill = !!resourceId && (!archived || !!entry);
  return <>
    <section>
      <h2 style={ribbonStyle}>Billing days {nameBadge}</h2>
      <div className="wp-fieldgrid inr-form-grid inr-grid-four">
        <Field label="Authorised days"><input name={name("authorisedDays")} type="number" className={editing ? undefined : "inr-calculated"}
          min="0" max={MAX_BILLING_DAYS} step="0.01" required={!!resourceId} readOnly={!editing}
          value={authorisedDays} onChange={(event) => setDaysOverride(event.target.value)} /></Field>
        <Field label="Worked days"><input name={name("workedDays")} type="number" disabled={!canBill}
          min="0" max={MAX_BILLING_DAYS} step="0.01" value={worked} onChange={(event) => setWorked(event.target.value)} /></Field>
        <Field label="Billed days"><input name={name("billedDays")} type="number" disabled={!canBill}
          min="0" max={MAX_BILLING_DAYS} step="0.01" value={billed} onChange={(event) => setBilled(event.target.value)} /></Field>
        <UnbilledDaysField {...unbilled} name={name("unbilledDays")} required={false} disabled={!canBill} />
        {canBill && (
          <Field label="Billing month"><input name={name("month")} type="month" required={!!entry}
            aria-invalid={missingMonth && !billingMonth || undefined}
            min="1000-01" max="9999-12" value={billingMonth} onChange={(event) => setMonth(event.target.value)} /></Field>
        )}
        {canBill && <BillingCoverageField name={name("billingCoverage")} initial={initialCoverage} />}
      </div>
    </section>
    <section>
      <h2 style={ribbonStyle}>Rates and expenses (INR) {nameBadge}</h2>
      <div className="wp-fieldgrid inr-form-grid">
        <div>
          <Field label="Billing rate / day (₹)"><input name={name("rate")} type="number" disabled={!resourceId}
            aria-describedby={multipleMonths ? name("rate-help") : undefined}
            required={!!resourceId} min="0" max="9999999999.99" step="0.01" defaultValue={billingRate} /></Field>
          {multipleMonths && <small id={name("rate-help")} className="wp-muted">Changing this rate updates every billing month for this resource.</small>}
        </div>
        {billingAmounts.map(([key, label]) => <Field key={key} label={label}><input name={name(key)} type="number"
          disabled={!canBill} min="0" max="9999999999.99" step="0.01" defaultValue={entry?.[key] ?? 0} /></Field>)}
      </div>
    </section>
    <section>
      <h2 style={ribbonStyle}>Remarks {nameBadge}</h2>
      <div className="wp-fieldgrid inr-form-grid">
        <Field label="Remark" wide><textarea className="inr-form-remark" name={name("remark")} disabled={!canBill}
          rows={3} maxLength={2000} defaultValue={entry?.remark}
          placeholder={billingRemarkSuggestion(authorisedDays === "" ? undefined : Number(authorisedDays), Number(worked), Number(billed), Number(unbilled.value))} /></Field>
      </div>
    </section>
  </>;
}

export default function ProjectOrderForm({ data, order, initialCompanyId, initialProjectId, refresh, onClose, onSaved, navigate }: {
  data: Workspace;
  order?: PurchaseOrder;
  initialCompanyId?: string;
  initialProjectId?: string;
  refresh: () => Promise<void>;
  onClose: () => void;
  onSaved: (id: string) => void;
  navigate: (page: string, target?: string) => void;
}) {
  const [companyId, setCompany] = useState(order?.companyId ?? initialCompanyId ?? "");
  const [projectId, setProject] = useState(order?.projectId ?? initialProjectId ?? "");
  const [startDate, setStartDate] = useState(order?.poStartDate ?? "");
  const [endDate, setEndDate] = useState(order?.poEndDate ?? "");
  const authorisedDays = poPeriodDays(startDate, endDate);
  const [location, setLocation] = useState(order?.location ?? data.companies.find((c) => c.id === companyId)?.location ?? "");
  const [drafts, setDrafts] = useState<AssignmentDraft[]>(() => order?.resourceIds.length
    ? order.resourceIds.map((resourceId, colorIndex) => ({ key: resourceId, previousResourceId: resourceId, resourceId, colorIndex }))
    : [{ key: "first", resourceId: "", colorIndex: 0 }]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [missingMonths, setMissingMonths] = useState<Set<string>>(new Set());
  const pending = useRef(false);
  const id = useRef(order?.id);
  const billingIds = useRef(new Map<string, string>());
  const queue = useDocumentQueue();
  const projects = data.projects.filter((p) => p.companyId === companyId);
  const assigned = new Set(data.resourceProjects.filter((line) => line.projectId === projectId).map((line) => line.resourceId));
  const people = new Map(data.resources.map((person) => [person.id, person]));
  const personLabel = (id: string) => {
    const person = people.get(id);
    return person?.archivedAt ? person.name + " (archived)" : person?.name ?? "Resource";
  };
  // Keep stable draft keys and the source assignment when changing project or person.
  // Existing billing fields stay mounted while the user chooses replacement resources.
  const selected = drafts.map((draft) => {
    const originalHere = order?.projectId === projectId && draft.previousResourceId === draft.resourceId;
    const eligible = assigned.has(draft.resourceId) && !people.get(draft.resourceId)?.archivedAt;
    return originalHere || eligible ? draft : { ...draft, resourceId: "" };
  });
  const selectedIds = new Set(selected.map((line) => line.resourceId));
  const available = data.resources.filter((person) => !person.archivedAt && assigned.has(person.id) && !selectedIds.has(person.id))
    .map((person) => ({ value: person.id, label: person.name }));
  const latestBilling = new Map<string, InrEntry>();
  const multipleMonths = new Set<string>();
  for (const entry of data.inrEntries) {
    if (entry.orderId !== order?.id) continue;
    if (latestBilling.has(entry.resourceId)) multipleMonths.add(entry.resourceId);
    if (entry.month > (latestBilling.get(entry.resourceId)?.month ?? ""))
      latestBilling.set(entry.resourceId, entry);
  }
  const originalPeriodDays = order && poPeriodDays(order.poStartDate ?? "", order.poEndDate ?? "");
  const coverageFor = (resourceId?: string) => {
    const entry = resourceId && latestBilling.get(resourceId);
    return entry ? resolveBillingCoverage(entry, order, multipleMonths.has(entry.resourceId) ? 2 : 1).basis : "po";
  };
  const title = order ? "Edit purchase order" : "New purchase order";

  function close() {
    if (!pending.current) {
      if (saved && id.current) onSaved(id.current);
      else onClose();
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (pending.current) return;
    const formElement = event.currentTarget;
    if (!saved) {
      setValidationAttempted(true);
      const invalidField = formElement.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:invalid, textarea:invalid");
      if (invalidField || !companyId || !projectId || selected.some((line) => !line.resourceId)) {
        setError("Review the highlighted fields to save the purchase order.");
        const menu = invalidField?.closest(".select-menu");
        if (menu) menu.querySelector("button")?.focus();
        else invalidField?.reportValidity();
        return;
      }
    }
    if (queue.validation) return;
    const form = new FormData(formElement);
    const orderId = id.current ??= crypto.randomUUID();
    pending.current = true;
    setBusy(true);
    setError("");
    let committed = saved;
    try {
      if (!committed) {
        const missing = new Set<string>();
        const billingEntries = selected.flatMap(({ resourceId, previousResourceId }) => {
          const field = (name: string) => String(form.get(`${name}-${resourceId}`) ?? "");
          const previous = previousResourceId ? latestBilling.get(previousResourceId) : undefined;
          const month = field("month");
          const billingCoverage = field("billingCoverage");
          const remark = field("remark").trim();
          const days = ["workedDays", "billedDays", "unbilledDays"].map(field);
          const [workedDays, billedDays, unbilledDays] = days.map(Number);
          const [expenses, bonus, bgv] = billingAmounts.map(([key]) => Number(field(key)));
          if (previous ? (
            month === previous.month && billingCoverage === coverageFor(previousResourceId) &&
            workedDays === previous.workedDays && billedDays === previous.billedDays && unbilledDays === previous.unbilledDays &&
            expenses === previous.expenses && bonus === previous.bonus && bgv === previous.bgv && remark === previous.remark
          ) : !days.some((value) => value !== "") && !(expenses || bonus || bgv || remark)) return [];
          if (!month) {
            missing.add(resourceId);
            return [];
          }
          const key = `${resourceId}/${month}`;
          const entryId = previous?.id ?? billingIds.current.get(key) ?? crypto.randomUUID();
          billingIds.current.set(key, entryId);
          return [{ id: entryId, edit: !!previous, resourceId, month, billingCoverage, workedDays, billedDays, unbilledDays, expenses, bonus, bgv, remark }];
        });
        setMissingMonths(missing);
        if (missing.size) {
          const field = formElement.elements.namedItem("month-" + [...missing][0]);
          if (field instanceof HTMLInputElement) field.focus();
          throw new Error("Choose a billing month for each resource with billing details.");
        }
        const response = await fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "saveProjectOrder", id: orderId, edit: !!order, companyId, projectId, location,
            number: form.get("number"), poStartDate: startDate, poEndDate: endDate,
            resources: selected.map(({ resourceId, previousResourceId }) => ({
              resourceId, previousResourceId,
              assignmentId: order?.resourceTerms.find((line) => line.resourceId === previousResourceId)?.assignmentId,
              billingRate: Number(form.get(`rate-${resourceId}`)),
              authorisedDays: Number(form.get(`authorisedDays-${resourceId}`)),
            })),
            billingEntries,
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not save the purchase order.");
        committed = true;
        setSaved(true);
      }
      const failures = await queue.upload(orderId);
      await refresh();
      if (failures.length) throw new Error("Retry the remaining files or remove them to finish.");
      onSaved(orderId);
    } catch (cause) {
      setError((committed ? "Purchase order saved. " : "") +
        (cause instanceof Error ? cause.message : "Could not finish saving."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="inr-order-page">
      <header className="wp-heading"><div>
        <button className="inr-order-back" type="button" onClick={close} disabled={busy}>
          <ArrowLeft size={16} /> {order ? "Back to purchase order" : "Back to purchase orders"}
        </button>
        <h1 id="project-order-heading">{title}</h1>
      </div></header>
      <form className="inr-order-form" aria-labelledby="project-order-heading" onSubmit={submit}
        noValidate data-validated={validationAttempted || undefined}>
        <fieldset className="po-form-lock" disabled={busy || saved}>
          <section>
            <h2>PO details</h2>
            <div className="wp-fieldgrid inr-form-grid inr-grid-four">
              <Field label="PO number"><input name="number" required maxLength={160} pattern={".*\\S.*"}
                title="Enter a PO number" defaultValue={order?.number} placeholder="e.g. PO-2026-0012" /></Field>
              <Field label="Company"><SelectMenu label="Company" value={companyId}
                required showValidation={validationAttempted}
                onChange={(id) => {
                  setCompany(id);
                  setProject("");
                  if (!order) {
                    setDrafts([{ key: crypto.randomUUID(), resourceId: "", colorIndex: 0 }]);
                    setLocation(data.companies.find((company) => company.id === id)?.location ?? "");
                  }
                }}
                options={[{ value: "", label: "Select a company" }, ...data.companies.map((c) => ({ value: c.id, label: c.name }))]} />
              </Field>
              <Field label="Project"><SelectMenu label="Project" value={projectId} disabled={!companyId}
                required showValidation={validationAttempted}
                onChange={(id) => {
                  setProject(id);
                  if (!order) setDrafts([{ key: crypto.randomUUID(), resourceId: "", colorIndex: 0 }]);
                }}
                options={[{ value: "", label: companyId ? "Select a project" : "Select a company first" },
                  ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
              </Field>
              {selected.map(({ key, resourceId, previousResourceId }, index) => {
                const label = index ? `Resource ${index + 1}` : "Resource";
                const placeholder = previousResourceId ? `Replace ${personLabel(previousResourceId)}` : "Select a resource";
                const canRemove = selected.length > 1 && !(previousResourceId && latestBilling.has(previousResourceId));
                const originalOption = previousResourceId && projectId === order?.projectId && !selectedIds.has(previousResourceId)
                  && !available.some((person) => person.value === previousResourceId)
                  ? [{ value: previousResourceId, label: personLabel(previousResourceId) }] : [];
                return <div className="project-order-resource" key={key}>
                  <Field label={label}><SelectMenu label={label} value={resourceId}
                    required showValidation={validationAttempted} disabled={!projectId}
                    onChange={(id) => setDrafts(drafts.map((line) => line.key === key ? { ...line, resourceId: id } : line))}
                    options={[
                      { value: "", label: !projectId ? "Select a project first" : available.length || resourceId || originalOption.length ? placeholder : "No assigned resources" },
                      ...(resourceId ? [{ value: resourceId, label: personLabel(resourceId) }] : []),
                      ...originalOption,
                      ...available,
                    ]} /></Field>
                  {canRemove && <button className="wp-textbtn" type="button"
                    aria-label={resourceId ? `Remove ${personLabel(resourceId)}` : `Remove ${label}`}
                    onClick={() => setDrafts(drafts.filter((line) => line.key !== key))}><X size={16} /></button>}
                </div>;
              })}
              <Field label="Location"><input value={location} onChange={(event) => setLocation(event.target.value)}
                placeholder="e.g. Bengaluru, India" maxLength={160} /></Field>
              {selected.every((line) => line.resourceId) && available.length > 0 && selected.length < 250 && (
                <Field label="Additional resources"><SelectMenu label="Add another resource" value=""
                  options={[{ value: "", label: "Add another resource", disabled: true }, ...available]}
                  onChange={(resourceId) => {
                    const colorIndex = (drafts.at(-1)?.colorIndex ?? -1) + 1;
                    setDrafts([...drafts, { key: crypto.randomUUID(), resourceId, colorIndex }]);
                  }} /></Field>
              )}
              {companyId && !projects.length && (
                <button className="wp-textbtn" type="button" onClick={() => navigate("companies", companyId + "/projects")}>
                  <FolderKanban size={16} /> Add a company project
                </button>
              )}
              {projectId && selected.some((line) => !line.resourceId) && !available.length && (
                <button className="wp-textbtn" type="button" onClick={() => navigate("resources", "new/" + companyId + "/" + projectId)}>
                  Add a resource
                </button>
              )}
            </div>
          </section>
          <section>
            <h2>PO period</h2>
            <div className="wp-fieldgrid inr-form-grid">
              <Field label="PO start date"><input name="start" type="date" required min="1000-01-01" max="9999-12-31" value={startDate}
                onChange={(event) => setStartDate(event.target.value)} /></Field>
              <Field label="PO end date"><input name="end" type="date" required min={startDate || "1000-01-01"} max="9999-12-31"
                value={endDate} onChange={(event) => setEndDate(event.target.value)} /></Field>
            </div>
          </section>
          {selected.map(({ key, resourceId, previousResourceId, colorIndex }, index) => {
            const term = order?.resourceTerms.find((line) => line.resourceId === previousResourceId);
            const savedDays = previousResourceId ? order?.authorisedDaysByResource[previousResourceId] : undefined;
            const defaultDays = savedDays !== undefined && savedDays !== originalPeriodDays ? savedDays : authorisedDays;
            return <ProjectOrderBillingFields key={key} resourceId={resourceId || undefined} colorIndex={colorIndex} editing={!!order}
              resourceName={selected.length > 1 ? (resourceId ? personLabel(resourceId) : `Resource ${index + 1}`) : undefined}
              archived={!!people.get(resourceId)?.archivedAt}
              defaultDays={defaultDays} startDate={startDate} entry={previousResourceId ? latestBilling.get(previousResourceId) : undefined}
              initialCoverage={coverageFor(previousResourceId)}
              multipleMonths={!!previousResourceId && multipleMonths.has(previousResourceId)}
              missingMonth={missingMonths.has(resourceId)} billingRate={term?.billingRate} />;
          })}
        </fieldset>
        <section>
          <h2>PO documents</h2>
          <div className="inr-form-grid">
            {order && <div className="inr-form-attachments" inert={busy}>
              <OrderAttachments data={{ ...data, orders: data.inrOrders, documents: data.inrDocuments }}
                orderId={order.id} refresh={refresh} allowUpload={false} embedded />
            </div>}
            <DocumentPicker queue={queue} busy={busy} caption="Upload once. The document appears in each assigned resource’s profile." />
          </div>
        </section>
        {error && <div className="project-form-feedback"><ErrorBox error={error} /></div>}
        <FormActions busy={busy} onClose={close} label={saved ? "Finish uploads" : order ? "Save purchase order" : "Create purchase order"} />
      </form>
    </div>
  );
}
