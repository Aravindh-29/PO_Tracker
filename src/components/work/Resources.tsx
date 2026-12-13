"use client";

import { useMemo, useState } from "react";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import SelectMenu from "../SelectMenu";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  FileText,
  FolderKanban,
  Paperclip,
  Pencil,
  Plus,
  ReceiptText,
  Trash2,
} from "lucide-react";
import type { Resource } from "@/server/types";
import { money } from "@/domain/finance";
import { initialDateFilter, type DateSort } from "@/domain/date-filter";
import { projectPeriodEntries, type PeriodEntry } from "@/domain/period-entries";
import DateFilter, { DateSortMenu } from "./DateFilter";
import ProjectResourceForm from "./ProjectResourceForm";
import ResourceProjectActivity from "./ResourceProjectActivity";
import DirectoryLedger from "./DirectoryLedger";
import ProtectedDelete from "./ProtectedDelete";
import {
  companyHues,
  datedOrders,
  directoryDates,
  hueStyle,
  OrderRows,
  ResourceRows,
  resourceCompanies,
} from "./DirectoryRows";
import { OrderAttachments } from "./OrderAttachments";
import {
  collect,
  Empty,
  HighlightRows,
  initials,
  matches,
  orderedEntries,
  Panel,
  type PageProps,
  Profit,
  SearchBox,
  Title,
} from "./shared";

export default function Resources({
  data,
  refresh,
  target,
  search,
  navigate,
}: PageProps) {
  const [query, setQuery] = useState(search ?? "");
  const [filterCompany, setFilterCompany] = useState("");
  const [filterPO, setFilterPO] = useState("");
  const [dateFilter, setDateFilter] = useState(initialDateFilter);
  const [dateSort, setDateSort] = useState<DateSort | "">("");
  const [highlightUnbilled, setHighlightUnbilled] = useState(false);
  const [removing, setRemoving] = useState<Resource | null>(null);
  const [id, tab, subpage, entryId] = target?.split("/") ?? [];
  const person = data.resources.find((r) => r.id === id);
  const company = data.companies.find((c) => c.id === person?.companyId);
  const projectById = new Map(data.projects.map((project) => [project.id, project]));
  const companyById = new Map(data.companies.map((item) => [item.id, item.name]));
  const openOrder = (id: string) => navigate("orders", id);
  const memberships = data.resourceProjects.filter((line) => line.resourceId === person?.id);
  const assignments = useMemo(() => !person ? resourceCompanies(data) : undefined, [data, person]);
  const all = useMemo(() => person ? [...data.entries, ...data.inrEntries].filter((e) => e.resourceId === person.id) : [], [data, person]);
  const orders = useMemo(() => {
    if (!person) return [];
    const billedOrders = new Set(all.map(entry => entry.orderId));
    return [...data.orders, ...data.inrOrders].filter(order =>
      billedOrders.has(order.id) || order.resourceIds.includes(person.id) ||
      order.resourceTerms.some(term => term.resourceId === person.id));
  }, [all, data, person]);
  const activeTab = tab === "orders" || tab === "documents" || tab === "ledger" || tab === "activity" ? tab : "projects";
  const hasDateControls = activeTab === "orders" || activeTab === "ledger";
  const selectedEntries = useMemo<PeriodEntry[]>(() => hasDateControls ? projectPeriodEntries(all, orders, dateFilter) : all,
    [all, orders, dateFilter, hasDateControls]);
  const projectPage = usePagedRows(memberships.length, person?.id);
  const documentPage = usePagedRows(orders.length, person?.id, 10);
  const editingResource = tab === "edit" || target?.endsWith("/edit-resource");
  if (id === "new" || (person && !person.archivedAt && editingResource)) {
    const profileTarget = target?.replace(/\/(edit-resource|edit)$/, "");
    return <ProjectResourceForm data={data} resource={person} companyId={id === "new" ? tab : undefined}
      projectId={id === "new" && projectById.get(subpage)?.companyId === tab ? subpage : undefined}
      refresh={refresh} onClose={() => navigate("resources", person ? profileTarget : undefined, { replace: true })}
      onSaved={(saved) => navigate("resources", person ? profileTarget : saved, { replace: true })} />;
  }
  const people = person ? [] : data.resources.filter(
    (r) => {
      if (r.archivedAt) return false;
      const companyIds = assignments?.get(r.id);
      return (!filterCompany || r.companyId === filterCompany || companyIds?.has(filterCompany)) &&
        (!query || matches(query, r.name, companyById.get(r.companyId) ?? "",
          ...Array.from(companyIds ?? [], (id) => companyById.get(id) ?? "")));
    },
  );
  const assignedProjects = new Set(orders.map((order) => order.projectId));
  for (const membership of memberships) assignedProjects.add(membership.projectId);
  const filterProject = tab === "orders" && subpage === "project" && entryId && assignedProjects.has(entryId) ? entryId : "";
  const selectedProject = projectById.get(filterProject);
  const selectedProjectOrders = new Set(orders.filter((order) => order.projectId === filterProject).map((order) => order.id));
  const orderIds = new Set(orders.map((o) => o.id));
  const docs = [...data.documents, ...data.inrDocuments].filter((d) => orderIds.has(d.orderId));
  const entries = activeTab === "orders" && filterProject
    ? selectedEntries.filter((e) => selectedProjectOrders.has(e.orderId))
    : activeTab === "ledger" && filterPO ? selectedEntries.filter((e) => e.orderId === filterPO) : selectedEntries;
  const totals = collect(entries);
  const dateControls = <>
    <DateFilter value={dateFilter} onChange={setDateFilter} dates={directoryDates(all, orders)} />
    <DateSortMenu value={activeTab === "ledger" ? dateSort || "newest" : dateSort} onChange={setDateSort}
      defaultLabel={activeTab === "ledger" ? null : undefined} />
  </>;
  const dashboardButton = person && (
    <button className="wp-btn" onClick={() => navigate("dashboard", person.id)}>
      Resource dashboard <ArrowUpRight size={15} />
    </button>
  );
  return (
    <>
      {!person || !company ? (
        <>
          <Title
            title="Resources"
            subtitle="Find a resource to review assigned POs, monthly entries and shared documents."
            actions={
              <button className="wp-btn primary" onClick={() => navigate("resources", filterCompany ? "new/" + filterCompany : "new")}>
                <Plus size={16} />
                Add resource
              </button>
            }
          />
          <Panel
            title="Resource directory"
            aside={<span className="wp-count">{people.length} resources</span>}
          >
            <div className="dir-listbar">
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="Search people"
              />
              <SelectMenu
                variant="filter"
                label="Company"
                value={filterCompany}
                onChange={setFilterCompany}
                options={[
                  { value: "", label: "All companies" },
                  ...data.companies.map((c) => ({
                    value: c.id,
                    label: c.name,
                  })),
                ]}
              />
            </div>
            <ResourceRows
              data={data}
              resources={people}
              companyId={filterCompany}
              resetKey={JSON.stringify([query, filterCompany])}
              open={(uid) => navigate("resources", uid)}
              onDelete={setRemoving}
            />
          </Panel>
        </>
      ) : (
        <>
          <div className="dir-back">
            <button onClick={() => navigate("resources")}>
              <ArrowLeft size={15} />
              All resources
            </button>
          </div>
          <section
            className={"dir-hero" + (activeTab === "ledger" ? " resource-ledger-hero" : "")}
            style={hueStyle(companyHues(data.companies), company.id)}
          >
            <div className="dir-herotop">
              <div className="dir-namegroup">
                <span className="dir-avatar">{initials(person.name)}</span>
                <div>
                  <small>{person.archivedAt ? "Archived resource" : memberships.length ? "Resource" : company.name}</small>
                  <h1>{person.name}</h1>
                </div>
              </div>
              <div className="dir-row-actions resource-profile-actions">
                {activeTab === "activity" && dashboardButton}
                {!person.archivedAt && <>
                  <button className="wp-btn" onClick={() => navigate("resources", target + "/edit-resource")}>
                    <Pencil size={14} /> Edit resource
                  </button>
                  <button className="wp-btn record-danger" onClick={() => setRemoving(person)}>
                    <Trash2 size={14} /> Delete resource
                  </button>
                </>}
              </div>
            </div>
            {activeTab !== "activity" && <div className="dir-herofoot">
              <div>
                <small>Billed revenue</small>
                <strong>{money(totals.revenue)}</strong>
              </div>
              <div>
                <small>Net profit</small>
                <strong>
                  <Profit value={totals.profit} />
                </strong>
              </div>
              <div>
                <small>Unbilled revenue</small>
                <strong>{money(totals.unbilled)}</strong>
              </div>
              {entries.some((entry) => entry.periodEstimate) && <small>Includes estimates based on covered days.</small>}
              {!memberships.length && <div>
                <small>Daily cost</small>
                <strong>
                  {money(person.costOverride ?? company.costPerDay)}
                </strong>
              </div>}
              {dashboardButton}
            </div>}
          </section>
          <nav className="dir-tabs" aria-label="Resource sections">
            {(
              [
                { value: "projects", label: "Project assignments", icon: FolderKanban, count: memberships.length },
                { value: "activity", label: "Project activity", icon: CalendarDays, count: null },
                {
                  value: "ledger",
                  label: "Billing ledger",
                  icon: ReceiptText,
                  count: all.length,
                },
                {
                  value: "orders",
                  label: "Purchase orders",
                  icon: FileText,
                  count: orders.length,
                },
                {
                  value: "documents",
                  label: "PO documents",
                  icon: Paperclip,
                  count: docs.length,
                },
              ] as const
            ).map(({ value, label, icon: Icon, count }) => (
              <button
                key={value}
                aria-current={activeTab === value ? "page" : undefined}
                onClick={() => {
                  if (value !== activeTab)
                    navigate(
                      "resources",
                      value === "projects" ? person.id : person.id + "/" + value,
                    );
                }}
              >
                <Icon size={16} />
                {label}
                {count !== null && <span>{count}</span>}
              </button>
            ))}
          </nav>
          {activeTab === "projects" && (
            <Panel title="Project assignments" aside={!person.archivedAt && (
              <button className="wp-btn" onClick={() => navigate("resources", target + "/edit-resource")}>
                <Pencil size={15} /> Manage assignments
              </button>
            )}>
              {memberships.length ? (
                <><ScrollRegion className="wp-table-scroll" key={projectPage.index} ref={projectPage.scrollRef} label="Project assignments"><table className="wp-table">
                  <thead><tr><th>Company</th><th>Project</th><th>Daily cost (INR)</th><th>Purchase orders</th></tr></thead>
                  <tbody>{memberships.slice(projectPage.start, projectPage.end).map((line) => {
                    const project = projectById.get(line.projectId);
                    return project && (
                      <tr key={line.projectId}>
                        <td>{companyById.get(project.companyId)}</td>
                        <td>{project.name}</td>
                        <td>{money(line.dailyCost)}</td>
                        <td><button type="button" className="wp-textbtn"
                          aria-label={`View purchase orders for ${person.name} on ${project.name}`}
                          onClick={() => navigate("resources", person.id + "/orders/project/" + project.id)}>View POs</button></td>
                      </tr>
                    );
                  })}</tbody>
                </table></ScrollRegion><TablePager page={projectPage} label="Project assignments" /></>
              ) : <Empty title="No project assignments" />}
            </Panel>
          )}
          {activeTab === "activity" && <ResourceProjectActivity key={person.id} data={data} resourceId={person.id} openOrder={openOrder} />}
          {activeTab === "ledger" && (
            <Panel
              title="Billing ledger"
              className="resource-billing-panel"
              aside={
                <span className="wp-count">
                  {entries.length} {entries.length === 1 ? "entry" : "entries"}
                </span>
              }
            >
              <div className="dir-listbar">
                <SelectMenu
                  variant="filter"
                  label="Filter ledger by PO"
                  value={filterPO}
                  onChange={setFilterPO}
                  options={[
                    { value: "", label: "All purchase orders" },
                    ...orders.map((o) => ({ value: o.id, label: o.number })),
                  ]}
                />
                {dateControls}
                <HighlightRows checked={highlightUnbilled} onChange={setHighlightUnbilled} />
              </div>
              <DirectoryLedger
                data={data}
                entries={orderedEntries(entries, dateSort || "newest")}
                highlightUnbilled={highlightUnbilled}
                resetKey={JSON.stringify([filterPO, dateFilter, dateSort])}
                page="resources" ledgerPath={person.id + "/ledger"}
                entryId={subpage === "entry" ? entryId : undefined} refresh={refresh} navigate={navigate}
              />
            </Panel>
          )}
          {activeTab === "orders" && (
            <Panel
              title="Assigned purchase orders"
              aside={!person.archivedAt && (
                <button className="wp-btn" onClick={() => navigate("orders", selectedProject
                  ? "new/" + selectedProject.companyId + "/" + selectedProject.id : "new/" + person.companyId)}>
                  <Plus size={15} />
                  New purchase order
                </button>
              )}
            >
              <div className="dir-listbar"><SelectMenu variant="filter" label="Filter orders by project"
                value={filterProject} onChange={(project) => navigate("resources",
                  person.id + "/orders" + (project ? "/project/" + project : ""), { replace: true, preserveScroll: true })}
                options={[{ value: "", label: "All projects" }, ...data.projects
                  .filter((project) => assignedProjects.has(project.id))
                  .map((project) => ({ value: project.id, label: project.name + " · " + companyById.get(project.companyId) }))]} />
                {dateControls}
              </div>
              <OrderRows
                data={data}
                entries={entries}
                orders={datedOrders(orders.filter((order) => !filterProject || order.projectId === filterProject), entries, dateFilter, dateSort)}
                resetKey={JSON.stringify([person.id, filterProject, dateFilter, dateSort])}
                open={openOrder}
              />
            </Panel>
          )}
          {activeTab === "documents" &&
            (orders.length ? (
              <><ScrollRegion className="dir-document-groups" label="Purchase order document groups" key={documentPage.index} ref={documentPage.scrollRef}>{orders.slice(documentPage.start, documentPage.end).map((o) => (
                <Panel
                  key={o.id}
                  title={o.number}
                  aside={
                    <button
                      className="wp-textbtn"
                      onClick={() => openOrder(o.id)}
                    >
                      View order <ChevronRight size={15} />
                    </button>
                  }
                >
                  <div className="dir-assignees">
                    Assigned to{" "}
                    {o.resourceIds
                      .map(
                        (uid) => data.resources.find((r) => r.id === uid)?.name,
                      )
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                  <OrderAttachments
                    data={{ ...data, orders, documents: docs }}
                    orderId={o.id}
                    refresh={refresh}
                    allowUpload={false}
                  />
                </Panel>
              ))}</ScrollRegion><TablePager page={documentPage} label="Purchase order document groups" /></>
            ) : (
              <Panel title="PO documents">
                <Empty title="No assigned purchase orders" />
              </Panel>
            ))}
        </>
      )}
      {removing && (
        <ProtectedDelete action="deleteResource" id={removing.id} label={removing.name}
          description="This removes the resource from the directory and future assignments. Their existing purchase orders, billing entries and reports remain available."
          refresh={refresh} onClose={() => setRemoving(null)}
          onDeleted={() => {
            setRemoving(null);
            if (person?.id === removing.id) navigate("resources", undefined, { replace: true });
          }} />
      )}
    </>
  );
}
