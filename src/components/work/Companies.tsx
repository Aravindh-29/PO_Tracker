"use client";

import { useMemo, useState } from "react";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  ChevronRight,
  FileText,
  FolderKanban,
  Pencil,
  Plus,
  ReceiptText,
  SlidersHorizontal,
  Trash2,
  Users,
} from "lucide-react";
import { money } from "@/domain/finance";
import { initialDateFilter, type DateSort } from "@/domain/date-filter";
import { projectPeriodEntries, type PeriodEntry } from "@/domain/period-entries";
import type { Company, Workspace } from "@/server/types";
import { DirectoryForm } from "./DirectoryForm";
import CompanyDefaults from "./CompanyDefaults";
import DateFilter, { DateSortMenu } from "./DateFilter";
import {
  companyHues,
  datedOrders,
  directoryDates,
  hueStyle,
  OrderRows,
  ResourceRows,
  resourceCompanies,
} from "./DirectoryRows";
import ProtectedDelete from "./ProtectedDelete";
import Projects from "./Projects";
import DirectoryLedger from "./DirectoryLedger";
import {
  collect,
  Empty,
  HighlightRows,
  orderedEntries,
  Panel,
  type PageProps,
  Profit,
  SearchBox,
  Title,
} from "./shared";

function companyRecords(data: Workspace) {
  type Records = Pick<Workspace, "projects" | "resources" | "orders" | "documents" | "entries">;
  const records = new Map<string, Records>(data.companies.map((c) => [c.id, {
    projects: [], resources: [], orders: [], documents: [], entries: [],
  }]));
  const orderOwners = new Map<string, string>();
  for (const orders of [data.orders, data.inrOrders]) for (const order of orders) {
    records.get(order.companyId)?.orders.push(order);
    orderOwners.set(order.id, order.companyId);
  }
  for (const project of data.projects) records.get(project.companyId)?.projects.push(project);
  for (const documents of [data.documents, data.inrDocuments]) for (const doc of documents)
    records.get(orderOwners.get(doc.orderId) ?? "")?.documents.push(doc);
  for (const entries of [data.entries, data.inrEntries]) for (const entry of entries)
    records.get(entry.companyId)?.entries.push(entry);
  const assignments = resourceCompanies(data);
  for (const resource of data.resources) {
    if (resource.archivedAt) continue;
    const companies = assignments.get(resource.id) ?? new Set<string>();
    companies.add(resource.companyId);
    for (const id of companies) records.get(id)?.resources.push(resource);
  }
  return new Map(Array.from(records, ([id, group]) => [id, { ...group, totals: collect(group.entries) }]));
}

export default function Companies({
  data,
  refresh,
  target,
  search,
  navigate,
}: PageProps) {
  const [query, setQuery] = useState(search ?? "");
  const [id, tab, defaultTab, entryId] = target?.split("/") ?? [];
  const company = data.companies.find((c) => c.id === id);
  const [highlightUnbilled, setHighlightUnbilled] = useState(false);
  const [dateFilter, setDateFilter] = useState(initialDateFilter);
  const [dateSort, setDateSort] = useState<DateSort | "">("");
  const [form, setForm] = useState<{
    kind: "companies" | "resources";
    id?: string;
  } | null>(id === "new" ? { kind: "companies" } : null);
  const [removal, setRemoval] = useState<Company | null>(null);
  const hues = companyHues(data.companies);
  const all = useMemo(() => companyRecords(data), [data]);
  const shown = data.companies.filter((c) =>
    c.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const details = company ? all.get(company.id) : undefined;
  const page = usePagedRows(shown.length, query);
  const removed = removal ? all.get(removal.id) : undefined;
  const activeTab = tab === "orders" || tab === "entries" || tab === "defaults" || tab === "projects"
    ? tab
    : "resources";
  const showingDefaults = activeTab === "defaults";
  const hasDateControls = activeTab === "orders" || activeTab === "entries";
  const filteredEntries = useMemo<PeriodEntry[]>(() => details && hasDateControls
    ? projectPeriodEntries(details.entries, details.orders, dateFilter) : details?.entries ?? [],
  [details, hasDateControls, dateFilter]);
  const detailTotals = collect(filteredEntries);
  const dateControls = details && <>
    <DateFilter value={dateFilter} onChange={setDateFilter} dates={directoryDates(details.entries, details.orders)} />
    <DateSortMenu value={dateSort} onChange={setDateSort} />
  </>;
  const actions = (c: Company) => (
    <div className="dir-row-actions">
      <button
        className="wp-btn"
        onClick={() => setForm({ kind: "companies", id: c.id })}
        aria-label={"Edit " + c.name}
      >
        <Pencil size={14} />
        Edit
      </button>
      <button
        className="wp-btn dir-danger"
        onClick={() => setRemoval(c)}
        aria-label={"Delete " + c.name}
      >
        <Trash2 size={14} />
        Delete
      </button>
    </div>
  );
  return (
    <>
      {!company || !details ? (
        <>
          <Title
            title="Companies"
            subtitle="Open a company to review its resources, purchase orders and billing ledger."
            actions={
              <button
                className="wp-btn primary"
                onClick={() => setForm({ kind: "companies" })}
              >
                <Plus size={16} />
                New company
              </button>
            }
          />
          <Panel
            title="Company directory"
            aside={
              <span className="wp-count">
                {shown.length} {shown.length === 1 ? "company" : "companies"}
              </span>
            }
          >
            <div className="dir-listbar">
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="Find a company"
              />
            </div>
            <ScrollRegion className="dir-companylist" label="Company directory" key={page.index} ref={page.scrollRef}>
              {shown.slice(page.start, page.end).map((c) => {
                const records = all.get(c.id)!;
                return (
                  <article
                    className="dir-companyrow"
                    data-company={c.name.trim().toLowerCase()}
                    key={c.id}
                    style={hueStyle(hues, c.id)}
                  >
                    <button
                      className="dir-companyopen"
                      onClick={() => navigate("companies", c.id)}
                      aria-label={"Open " + c.name}
                    >
                      <span className="dir-namegroup">
                        <span className="dir-avatar">
                          <Building2 size={20} />
                        </span>
                        <span>
                          <strong>{c.name}</strong>
                          <small>
                            {records.resources.length} resources ·{" "}
                            {records.orders.length} POs
                          </small>
                        </span>
                      </span>
                      <span className="dir-value">
                        <small>Billed revenue</small>
                        <b>{money(records.totals.revenue)}</b>
                      </span>
                      <span className="dir-value">
                        <small>Net profit</small>
                        <b>
                          <Profit value={records.totals.profit} />
                        </b>
                      </span>
                      <ChevronRight className="dir-arrow" size={16} />
                    </button>
                    {actions(c)}
                  </article>
                );
              })}
            </ScrollRegion>
            <TablePager page={page} label="Companies" />
            {!shown.length && <Empty title="No matching companies" />}
          </Panel>
        </>
      ) : (
        <>
          <div className="dir-back">
            <button onClick={() => navigate("companies", showingDefaults ? company.id : undefined)}>
              <ArrowLeft size={15} />
              {showingDefaults ? "Back" : "All companies"}
            </button>
          </div>
          <section className="dir-hero" style={hueStyle(hues, company.id)}>
            <div className="dir-herotop">
              <div className="dir-namegroup">
                <span className="dir-avatar">
                  <Building2 size={24} />
                </span>
                <div>
                  <small>Company</small>
                  <h1>{company.name}</h1>
                </div>
              </div>
              <div className="wp-actions">
                {!showingDefaults && (
                  <button
                    className="wp-btn"
                    onClick={() => navigate("companies", company.id + "/defaults")}
                  >
                    <SlidersHorizontal size={15} /> Company defaults
                  </button>
                )}
                {actions(company)}
              </div>
            </div>
            <div className="dir-herofoot">
              <div>
                <small>Billed revenue</small>
                <strong>{money(detailTotals.revenue)}</strong>
              </div>
              <div>
                <small>Net profit</small>
                <strong>
                  <Profit value={detailTotals.profit} />
                </strong>
              </div>
              <div>
                <small>Unbilled revenue</small>
                <strong>{money(detailTotals.unbilled)}</strong>
              </div>
              {filteredEntries.some((entry) => entry.periodEstimate) && <small>Includes estimates based on covered days.</small>}
              <button
                className="wp-btn"
                onClick={() => navigate("dashboard", "company:" + company.id)}
              >
                Company dashboard <ArrowUpRight size={15} />
              </button>
            </div>
          </section>
          {showingDefaults ? (
            <CompanyDefaults
              company={company}
              resources={details.resources.filter((resource) => resource.companyId === company.id)}
              refresh={refresh}
              showResources={defaultTab === "resource-rates"}
              navigate={(showResources) => navigate(
                "companies",
                company.id + (showResources ? "/defaults/resource-rates" : "/defaults"),
              )}
            />
          ) : (
            <nav className="dir-tabs" aria-label="Company sections">
              {(
                [
                  { value: "projects", label: "Projects", icon: FolderKanban, count: details.projects.length },
                  {
                    value: "resources",
                    label: "Resources",
                    icon: Users,
                    count: details.resources.length,
                  },
                  {
                    value: "orders",
                    label: "Purchase orders",
                    icon: FileText,
                    count: details.orders.length,
                  },
                  {
                    value: "entries",
                    label: "Billing history",
                    icon: ReceiptText,
                    count: details.entries.length,
                  },
                ] as const
              ).map(({ value, label, icon: Icon, count }) => (
                <button
                  key={value}
                  aria-current={activeTab === value ? "page" : undefined}
                  onClick={() => {
                    if (value !== activeTab)
                      navigate(
                        "companies",
                        value === "resources"
                          ? company.id
                          : company.id + "/" + value,
                      );
                  }}
                >
                  <Icon size={16} />
                  {label}
                  <span>{count}</span>
                </button>
              ))}
            </nav>
          )}
          {activeTab === "projects" && <Projects company={company} data={data} refresh={refresh} navigate={navigate} />}
          {activeTab === "resources" && (
            <Panel
              title="Resources"
              aside={
                <button
                  className="wp-btn"
                  onClick={() => navigate("resources", "new/" + company.id)}
                >
                  <Plus size={15} />
                  Add resource
                </button>
              }
            >
              <ResourceRows
                data={data}
                resources={details.resources}
                companyId={company.id}
                resetKey={company.id}
                open={(person) => navigate("resources", person)}
              />
            </Panel>
          )}
          {activeTab === "orders" && (
            <Panel
              title="Purchase orders"
              aside={
                <button
                  className="wp-btn"
                  onClick={() => navigate("orders", "new/" + company.id)}
                >
                  <Plus size={15} />
                  New purchase order
                </button>
              }
            >
              <div className="dir-listbar">{dateControls}</div>
              <OrderRows
                data={data}
                entries={filteredEntries}
                orders={datedOrders(details.orders, filteredEntries, dateFilter, dateSort)}
                resetKey={JSON.stringify([company.id, dateFilter, dateSort])}
                open={(order) => navigate("orders", order)}
                openResource={(id) => navigate("resources", id)}
              />
            </Panel>
          )}
          {activeTab === "entries" && (
            <Panel title={company.name + " ledger"} aside={
              <HighlightRows checked={highlightUnbilled} onChange={setHighlightUnbilled} />
            }>
              <div className="dir-listbar">{dateControls}</div>
              <DirectoryLedger
                data={data}
                entries={orderedEntries(filteredEntries, dateSort || "newest")}
                highlightUnbilled={highlightUnbilled}
                resetKey={JSON.stringify([dateFilter, dateSort])}
                page="companies" ledgerPath={company.id + "/entries"}
                entryId={defaultTab === "entry" ? entryId : undefined} refresh={refresh} navigate={navigate}
              />
            </Panel>
          )}
        </>
      )}
      {form && (
        <DirectoryForm
          kind={form.kind}
          id={form.id}
          initialCompanyId={company?.id}
          data={data}
          refresh={refresh}
          onClose={() => setForm(null)}
          onSaved={(saved) => {
            if (saved) navigate(form.kind, saved);
          }}
        />
      )}
      {removed && removal && (
        <ProtectedDelete
          action="deleteCompany"
          id={removal.id}
          label={removal.name}
          companyName={removal.name}
          refresh={refresh}
          description={`This removes ${removed.projects.length} projects, ${removed.orders.length} purchase orders, ${removed.entries.length} billing entries and ${removed.documents.length} document files. Resource profiles with assignments at other companies are retained.`}
          onClose={() => setRemoval(null)}
          onDeleted={() => {
            setRemoval(null);
            if (company) navigate("companies");
          }}
        />
      )}
    </>
  );
}
