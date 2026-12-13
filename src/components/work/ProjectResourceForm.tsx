"use client";

import { useState } from "react";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import type { Resource, Workspace } from "@/server/types";
import SelectMenu from "../SelectMenu";
import { ErrorBox, Field, FormActions, useSave, values } from "./shared";
import "./inr-orders.css";

type Assignment = { key: string; companyId: string; projectId: string; dailyCost: string };
const empty = (key: string, companyId = ""): Assignment => ({ key, companyId, projectId: "", dailyCost: "" });

export default function ProjectResourceForm({ data, resource, companyId, projectId, refresh, onClose, onSaved }: {
  data: Workspace;
  resource?: Resource;
  companyId?: string;
  projectId?: string;
  refresh: () => Promise<void>;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [rows, setRows] = useState<Assignment[]>(() => resource
    ? data.resourceProjects.filter((line) => line.resourceId === resource.id).map((line) => ({
        key: line.projectId, projectId: line.projectId, dailyCost: String(line.dailyCost),
        companyId: data.projects.find((project) => project.id === line.projectId)?.companyId ?? "",
      }))
    : [{ ...empty("initial", companyId), projectId: projectId ?? "" }]);
  const save = useSave(refresh);
  const update = (key: string, changes: Partial<Assignment>) =>
    setRows((current) => current.map((line) => line.key === key ? { ...line, ...changes } : line));
  return (
    <div className="inr-order-page">
      <header className="wp-heading"><div>
        <button className="inr-order-back" type="button" onClick={onClose}><ArrowLeft size={16} /> Back to {resource ? "resource" : "directory"}</button>
        <h1>{resource ? "Edit resource" : "New resource"}</h1>
      </div></header>
      <form className="inr-order-form" onSubmit={(event) => {
        const form = values(event);
        if ((!resource && !rows.length) || rows.some((row) => !row.projectId || !row.dailyCost.trim())) {
          save.setError("Choose a project and enter the daily cost for each assignment.");
          return;
        }
        void save.save({
          action: "saveResource", id: resource?.id, name: form.get("name"),
          companyId: resource?.companyId ?? rows[0].companyId,
          projectAssignments: rows.map(({ projectId, dailyCost }) => ({ projectId, dailyCost: Number(dailyCost) })),
        }, (id) => { if (id) onSaved(id); });
      }}>
        <fieldset className="po-form-lock" disabled={save.busy}>
          <section>
            <h2>Resource details</h2>
            <div className="wp-fieldgrid inr-form-grid">
              <Field label="Resource name" wide><input name="name" required maxLength={160} defaultValue={resource?.name} /></Field>
            </div>
          </section>
          <section>
            <h2>Project assignments</h2>
            <div className="project-assignment-list">
              {rows.map((row, index) => (
                <div className="project-assignment-row" key={row.key}>
                  <Field label="Company">
                    <SelectMenu label={`Company for assignment ${index + 1}`} value={row.companyId}
                      onChange={(id) => update(row.key, { companyId: id, projectId: "", dailyCost: "" })}
                      options={[{ value: "", label: "Select a company" }, ...data.companies.map((company) => ({ value: company.id, label: company.name }))]} />
                  </Field>
                  <Field label="Project">
                    <SelectMenu label={`Project for assignment ${index + 1}`} value={row.projectId}
                      disabled={!row.companyId}
                      onChange={(id) => update(row.key, { projectId: id })}
                      options={[{ value: "", label: row.companyId ? "Select a project" : "Select a company first" },
                        ...data.projects.filter((project) => project.companyId === row.companyId &&
                          !rows.some((other) => other.key !== row.key && other.projectId === project.id))
                          .map((project) => ({ value: project.id, label: project.name }))]} />
                  </Field>
                  <Field label="Daily cost (₹)"><input type="number" required min="0" max="9999999999.99" step="0.01"
                    value={row.dailyCost} onChange={(event) => update(row.key, { dailyCost: event.target.value })} /></Field>
                  <button type="button" className="wp-btn inr-delete" aria-label={`Remove assignment ${index + 1}`}
                    onClick={() => setRows((current) => current.filter((line) => line.key !== row.key))} disabled={!resource && rows.length === 1}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              <button type="button" className="wp-btn" onClick={() => setRows((current) => [...current, empty(crypto.randomUUID(), companyId)])}>
                <Plus size={16} /> Add project assignment
              </button>
            </div>
          </section>
        </fieldset>
        {save.error && <div className="project-form-feedback"><ErrorBox error={save.error} /></div>}
        <FormActions busy={save.busy} onClose={onClose} label={resource ? "Save resource" : "Create resource"} />
      </form>
    </div>
  );
}
