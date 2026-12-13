"use client";

import { useState } from "react";
import SelectMenu from "../SelectMenu";
import type { PageProps } from "./shared";
import {
  Dialog,
  ErrorBox,
  Field,
  FormActions,
  useSave,
  values,
} from "./shared";

const names = {
  companies: "company",
  resources: "resource",
};

export function DirectoryForm({
  kind,
  id,
  data,
  refresh,
  onClose,
  onSaved,
  initialCompanyId,
}: Pick<PageProps, "data" | "refresh"> & {
  kind: "companies" | "resources";
  id?: string;
  initialCompanyId?: string;
  onClose: () => void;
  onSaved?: (id?: string) => void;
}) {
  const resource = data.resources.find((r) => r.id === id),
    company = data.companies.find((c) => c.id === id);
  const [companyId, setCompanyId] = useState(
    resource?.companyId ?? initialCompanyId ?? data.companies[0]?.id ?? "",
  );
  const { save, busy, error } = useSave(refresh);
  return (
    <Dialog
      title={(id ? "Edit " : "New ") + names[kind]}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          const f = values(e);
          const payload = {
            action: kind === "companies" ? "saveCompany" : "saveResource",
            id,
            name: f.get("name"),
            ...(kind === "companies" ? { location: f.get("location") } : { companyId }),
          };
          void save(payload, (saved) => {
            onSaved?.(saved ?? id);
            onClose();
          });
        }}
      >
        <div className="wp-fieldgrid">
          <Field
            label={kind === "companies" ? "Company name" : "Resource name"}
            wide
          >
            <input
              name="name"
              required
              defaultValue={company?.name ?? resource?.name ?? ""}
            />
          </Field>
          {kind === "companies" ? (
            <Field label="Location" wide>
              <input name="location" maxLength={160} defaultValue={company?.location} placeholder="e.g. Bengaluru, India" />
            </Field>
          ) : (
            <Field label="Company" wide>
              <SelectMenu
                label="Company"
                required
                value={companyId}
                onChange={setCompanyId}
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
          )}
        </div>
        <ErrorBox error={error} />
        <FormActions
          busy={busy}
          onClose={onClose}
          label={id ? "Save changes" : "Create " + names[kind]}
        />
      </form>
    </Dialog>
  );
}
