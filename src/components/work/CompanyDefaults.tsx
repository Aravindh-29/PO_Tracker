"use client";

import { useState } from "react";
import { SlidersHorizontal, Users } from "lucide-react";
import type { Company, Resource } from "@/server/types";
import ProfitShareEditor from "./ProfitShareEditor";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import { Empty, ErrorBox, Field, Panel, useSave, values } from "./shared";
import "./company-defaults.css";

const amount = { type: "number", min: 0, max: 9999999999.99, step: "0.01" };

function DefaultFields({ company, refresh }: {
  company: Company;
  refresh: () => Promise<void>;
}) {
  const { save, busy, error } = useSave(refresh);
  const [saved, setSaved] = useState(false);

  return (
    <form
      className="company-default-fields"
      key={`${company.costPerDay}/${company.taxRate}`}
      onChange={() => setSaved(false)}
      onSubmit={(event) => {
        const form = values(event);
        setSaved(false);
        void save({
          action: "saveCompany",
          id: company.id,
          costPerDay: Number(form.get("cost")),
          taxRate: Number(form.get("tax")),
        }, () => setSaved(true));
      }}
    >
      <fieldset disabled={busy}>
        <div className="company-default-grid">
          <Field label="Default daily cost (₹)">
            <input {...amount} name="cost" defaultValue={company.costPerDay} required />
          </Field>
          <Field label="Tax on revenue (%)">
            <input {...amount} max={100} name="tax" defaultValue={company.taxRate} required />
          </Field>
        </div>
      </fieldset>
      <ErrorBox error={error} />
      <footer className="company-default-save">
        {saved && <span role="status">Company defaults saved</span>}
        <button className="wp-btn primary" disabled={busy}>
          {busy ? "Saving…" : "Save defaults"}
        </button>
      </footer>
    </form>
  );
}

function ResourceRate({ company, resource, refresh }: {
  company: Company;
  resource: Resource;
  refresh: () => Promise<void>;
}) {
  const { save, busy, error } = useSave(refresh);
  const [saved, setSaved] = useState(false);

  return (
    <form
      aria-label={`Rates for ${resource.name}`}
      className="company-resource-rate"
      key={resource.costOverride ?? "company"}
      onChange={() => setSaved(false)}
      onSubmit={(event) => {
        const form = values(event);
        const cost = form.get("cost");
        setSaved(false);
        void save({
          action: "saveResourceRates",
          id: resource.id,
          companyId: company.id,
          costOverride: cost === "" ? null : Number(cost),
        }, () => setSaved(true));
      }}
    >
      <fieldset disabled={busy}>
        <strong>{resource.name}</strong>
        <Field label="Daily cost (₹)">
          <input {...amount} name="cost" defaultValue={resource.costOverride ?? ""} placeholder={String(company.costPerDay)} />
        </Field>
        <button className="wp-btn" aria-label={`Save rates for ${resource.name}`}>
          {busy ? "Saving…" : "Save rates"}
        </button>
      </fieldset>
      <ErrorBox error={error} />
      {saved && <span className="company-rate-status" role="status">Rates saved for {resource.name}</span>}
    </form>
  );
}

export default function CompanyDefaults({ company, resources, refresh, showResources, navigate }: {
  company: Company;
  resources: Resource[];
  refresh: () => Promise<void>;
  showResources: boolean;
  navigate: (showResources: boolean) => void;
}) {
  const page = usePagedRows(resources.length, company.id);
  return (
    <Panel title="Company defaults">
      <nav className="dir-tabs company-default-tabs" aria-label="Company default sections">
        <button aria-current={showResources ? undefined : "page"} onClick={() => navigate(false)}>
          <SlidersHorizontal size={16} /> Company-wide settings
        </button>
        <button aria-current={showResources ? "page" : undefined} onClick={() => navigate(true)}>
          <Users size={16} /> Resource rates
        </button>
      </nav>
      {showResources ? (
        resources.length > 0 ? (
          <><ScrollRegion className="company-resource-rates" label="Resource rates" key={page.index} ref={page.scrollRef}>
            <p className="wp-muted">Leave a rate blank to use the company default.</p>
            {resources.slice(page.start, page.end).map((resource) => (
              <ResourceRate key={resource.id} resource={resource} company={company} refresh={refresh} />
            ))}
          </ScrollRegion><TablePager page={page} label="Resource rates" /></>
        ) : <Empty title="Add a resource to set an individual rate" />
      ) : (
        <>
          <DefaultFields company={company} refresh={refresh} />
          <section className="company-profit-shares" aria-label="Profit sharing">
            <h3>Profit sharing</h3>
            <ProfitShareEditor company={company} refresh={refresh} />
          </section>
        </>
      )}
    </Panel>
  );
}
