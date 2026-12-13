"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Download, Pencil, Plus, RotateCcw, Trash2, UsersRound } from "lucide-react";
import { dateRange, initialDateFilter, matchesDate, poCreationDate } from "@/domain/date-filter";
import { projectPeriodEntries, type PeriodEntry } from "@/domain/period-entries";
import { poMonthCoverage } from "@/domain/po-months";
import type { InrEntry } from "@/server/types";
import SelectMenu from "../SelectMenu";
import DateFilter from "./DateFilter";
import { companyHues, hueStyle } from "./DirectoryRows";
import CompanyReportTable, { companyReports, reportLayout, reportTitles, type ReportView, type ResourceResultFilters } from "./CompanyReportTable";
import InrOrderForm from "./InrOrderForm";
import { OrderForm } from "./OrderForm";
import OrderFilterMenu from "./OrderFilterMenu";
import ProjectOrderForm from "./ProjectOrderForm";
import ProjectBillingForm from "./ProjectBillingForm";
import InrOrderTable, {
  dateLabel,
  groupRegisterRows,
  InrClassicOrderTable,
  orderTableColumns,
  sortColumns,
  type OrderRow,
  type OrderTableView,
  type Sort,
  type SortKey,
} from "./InrOrderTable";
import InrRegisterSummary, { registerSummaryMetrics } from "./InrRegisterSummary";
import { OrderAttachments } from "./OrderAttachments";
import ProtectedDelete from "./ProtectedDelete";
import {
  collect,
  HighlightRows,
  matches,
  monthLabel,
  Panel,
  SearchBox,
  Title,
  type PageProps,
} from "./shared";
import "./inr-orders.css";
import "./inr-register-views.css";

const view = "orders";
const defaultSort: Sort = { key: "company", direction: "ascending" };
const allResourceResults: ResourceResultFilters = { companyCount: "all", profitability: "all" };
const companyCountOptions: { value: ResourceResultFilters["companyCount"]; label: string }[] = [
  { value: "all", label: "All company counts" }, { value: "single", label: "Single company" }, { value: "multiple", label: "Multiple companies" },
];
const profitabilityOptions: { value: ResourceResultFilters["profitability"]; label: string }[] = [
  { value: "all", label: "All results" }, { value: "profit", label: "Profit" },
  { value: "loss", label: "Loss" }, { value: "even", label: "Break-even" },
];
const primarySortKeys: SortKey[] = ["period", "createdAt", "number", "company", "project", "resource"];
const makeSortOptions = (columns: readonly { key: SortKey; label: string }[], periodLabel: string) => [
  ...primarySortKeys.flatMap((key) => columns.filter((column) => column.key === key)),
  ...columns.filter(({ key }) => !primarySortKeys.includes(key)),
].flatMap(({ key, label }) => {
  const dateLabel = key === "createdAt" ? "Created" : key === "period" ? periodLabel : key === "coverage" ? label : undefined;
  return [{
    value: key + "-ascending",
    label: dateLabel ? dateLabel + " · Oldest first" : label + " ↑",
    sort: { key, direction: "ascending" } as const,
  }, {
    value: key + "-descending",
    label: dateLabel ? dateLabel + " · Newest first" : label + " ↓",
    sort: { key, direction: "descending" } as const,
  }];
});

export default function InrOrders({
  data,
  refresh,
  navigate,
  target,
  search,
  sidebarToggle,
  report,
}: PageProps & { sidebarToggle?: ReactNode; report?: ReportView }) {
  const reporting = !!report;
  const singleCompanyReport = report === "company-reports";
  const resourceReport = report === "resource-profitability";
  const layout = report ? reportLayout(report) : undefined;
  const defaultView = reporting ? "classic" : "grouped";
  const tableViewKey = reporting ? "company-report-view" : "inr-register-view";
  const linkedProject = target?.startsWith("project:") ? target.slice("project:".length) : "";
  const initialProject = data.projects.find((project) => project.id === linkedProject);
  const [companySelection, setCompanies] = useState(initialProject ? [initialProject.companyId] : []);
  const [projectIds, setProjects] = useState(initialProject ? [initialProject.id] : []);
  const [resourceFilters, setResourceFilters] = useState(allResourceResults);
  const [query, setQuery] = useState(search ?? "");
  const [highlightUnbilled, setHighlightUnbilled] = useState(false);
  const initialSort: Sort = layout ? { key: layout.initialSort, direction: "ascending" } : defaultSort;
  const [sort, setSort] = useState(initialSort);
  const [tableView, setTableView] = useState<OrderTableView>(defaultView);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  useEffect(() => {
    try {
      const savedView = sessionStorage.getItem(tableViewKey);
      if (savedView === "classic" || savedView === "grouped") setTableView(savedView);
    } catch {
      // The view is still available when storage is unavailable.
    }
  }, [tableViewKey]);
  function selectTableView(next: OrderTableView) {
    setTableView(next);
    if (!reporting && !orderTableColumns(next).includes(sort.key)) setSort(initialSort);
    try {
      sessionStorage.setItem(tableViewKey, next);
    } catch {
      // The current view still works without storage.
    }
  }
  const [remove, setRemove] = useState<{
    orderId: string;
    entry?: InrEntry;
  } | null>(null);
  const [managedEntryId, setManagedEntryId] = useState("");
  const [orderId, action, entryId, field] = (reporting ? undefined : target)?.split("/") ?? [];
  const allOrders = [...data.inrOrders, ...data.orders];
  const allDocuments = [...data.inrDocuments, ...data.documents];
  const allEntries = [
    ...data.inrEntries,
    ...data.entries.map((entry) => ({ ...entry, poStartDate: null, poEndDate: null })),
  ];
  const [billingFilter, setBillingFilter] = useState(() => initialDateFilter(
    allEntries.reduce((latest, entry) => entry.month.slice(0, 4) > latest ? entry.month.slice(0, 4) : latest, "") || undefined,
  ));
  const [creationFilter, setCreationFilter] = useState(() => initialDateFilter());
  const [dateBasis, setDateBasis] = useState("billing");
  const [multipleResources, setMultipleResources] = useState(false);
  const selectedOrder = allOrders.find((order) => order.id === orderId);
  const register = !reporting && !selectedOrder;
  const byCreation = register && dateBasis === "creation";
  const sharedOnly = register && multipleResources;
  const dateFilter = byCreation ? creationFilter : billingFilter;
  const range = dateRange(dateFilter);
  const monthlyOrder = data.orders.some((order) => order.id === orderId);
  const hasOrderPeriod = !!selectedOrder?.poStartDate;
  const selectedProject = data.projects.find((project) => project.id === selectedOrder?.projectId);
  const selectedEntries = selectedOrder
    ? allEntries.filter((entry) => entry.orderId === selectedOrder.id)
    : [];
  const formEntry = selectedEntries.find((entry) => entry.id === entryId);
  const managedEntry = selectedEntries.find((entry) => entry.id === managedEntryId)
    ?? selectedEntries[0];
  const hasActiveAssignee = !!selectedOrder && data.resources.some((r) =>
    !r.archivedAt && selectedOrder.resourceIds.includes(r.id));
  const canAddPeriod = !!selectedOrder && !monthlyOrder && selectedOrder.resourceIds.length <= 1 &&
    (hasActiveAssignee || (!selectedOrder.resourceIds.length &&
      data.resources.some((r) => r.companyId === selectedOrder.companyId && !r.archivedAt)));
  if (orderId === "new" || (hasOrderPeriod && action === "edit-order")) {
    const fromProject = data.projects.find((project) => project.id === entryId && project.companyId === action);
    return <ProjectOrderForm
      data={data}
      order={selectedOrder}
      initialCompanyId={data.companies.find((company) => company.id === action)?.id}
      initialProjectId={fromProject?.id}
      refresh={refresh}
      navigate={navigate}
      onClose={() => navigate(view, selectedOrder?.id, { replace: true })}
      onSaved={(id) => navigate(view, id, { replace: true })}
    />;
  }
  if (
    selectedOrder && !monthlyOrder && !hasOrderPeriod &&
    ((action === "add" && canAddPeriod) || (action === "edit" && formEntry))
  ) {
    return (
      <InrOrderForm
        data={data}
        order={selectedOrder}
        entry={action === "edit" ? formEntry : undefined}
        focusRemark={field === "remark"}
        refresh={refresh}
        onClose={() => navigate(view, selectedOrder?.id, { replace: true })}
        onSaved={(id) => navigate(view, id, { replace: true })}
      />
    );
  }

  const companiesById = new Map(
    data.companies.map((company) => [company.id, company]),
  );
  const defaultCompanyId = data.companies[0]?.id ?? "";
  const reportCompanyId = companySelection.find((id) => companiesById.has(id)) ?? defaultCompanyId;
  const reportCompanyName = singleCompanyReport ? companiesById.get(reportCompanyId)?.name : undefined;
  const pageTitle = reportCompanyName ? reportCompanyName + " reports" : report ? reportTitles[report] : "Purchase orders";
  const companyIds = singleCompanyReport ? (reportCompanyId ? [reportCompanyId] : []) : companySelection;
  const projectsInScope = data.projects.filter((project) => !companyIds.length || companyIds.includes(project.companyId));
  const onlyProject = projectIds.length === 1 ? projectsInScope.find((project) => project.id === projectIds[0]) : undefined;
  const newOrderCompany = onlyProject?.companyId ?? (companyIds.length === 1 ? companyIds[0] : undefined);
  const hues = companyHues(data.companies);
  const resourceNames = new Map(
    data.resources.map((resource) => [resource.id, resource.name]),
  );
  const projectNames = new Map(data.projects.map((project) => [project.id, project.name]));
  const entriesByOrder = new Map<string, InrEntry[]>();
  for (const entry of allEntries) {
    const entries = entriesByOrder.get(entry.orderId);
    if (entries) entries.push(entry);
    else entriesByOrder.set(entry.orderId, [entry]);
  }
  const assigneesByOrder = new Map(allOrders.map((order) => {
    const ids = new Set(order.resourceIds);
    for (const line of order.resourceTerms) ids.add(line.resourceId);
    for (const entry of entriesByOrder.get(order.id) ?? []) ids.add(entry.resourceId);
    return [order.id, [...ids]] as const;
  }));
  const attachmentsByOrder = new Map<string, number>();
  for (const { orderId } of allDocuments) {
    attachmentsByOrder.set(orderId, (attachmentsByOrder.get(orderId) ?? 0) + 1);
  }
  const ordersInScope = selectedOrder
    ? [selectedOrder]
    : allOrders.filter(
        (order) => (!companyIds.length || companyIds.includes(order.companyId)) &&
          (!projectIds.length || (!!order.projectId && projectIds.includes(order.projectId))) &&
          (!sharedOnly || (assigneesByOrder.get(order.id)?.length ?? 0) > 1),
      );
  const dateOptions = byCreation ? ordersInScope.map((order) => poCreationDate(order.createdAt)) : ordersInScope.flatMap((order) => [
    order.poStartDate, order.poEndDate,
    ...(entriesByOrder.get(order.id) ?? []).flatMap((entry) => [entry.month, entry.poStartDate, entry.poEndDate]),
  ]);
  const orders = byCreation
    ? ordersInScope.filter((order) => matchesDate(range, poCreationDate(order.createdAt)))
    : ordersInScope;
  const periodEntriesByOrder = new Map<string, PeriodEntry<InrEntry>[]>();
  if (!byCreation && range !== undefined) {
    const sources = orders.flatMap((order) => entriesByOrder.get(order.id) ?? []);
    for (const entry of projectPeriodEntries(sources, orders, dateFilter)) {
      const group = periodEntriesByOrder.get(entry.orderId);
      if (group) group.push(entry);
      else periodEntriesByOrder.set(entry.orderId, [entry]);
    }
  }
  const poLevelSearch = register || singleCompanyReport || report === "po-summary";
  const assignmentRows = orders
    .flatMap<OrderRow>((order) => {
      const company = companiesById.get(order.companyId);
      const orderEntries = entriesByOrder.get(order.id) ?? [];
      const base = {
        order,
        coverage: poMonthCoverage(order, orderEntries),
        number: order.number,
        company: company?.name ?? "",
        project: order.projectId ? projectNames.get(order.projectId) ?? "" : "",
        location: order.location ?? company?.location ?? "",
        companyStyle: hueStyle(hues, order.companyId),
        attachmentCount: attachmentsByOrder.get(order.id) ?? 0,
      };
      const entries = byCreation || range === undefined ? orderEntries : periodEntriesByOrder.get(order.id) ?? [];
      const assignedIds = assigneesByOrder.get(order.id) ?? [];
      if (poLevelSearch && query && !matches(query, base.number, base.company, base.project, base.location,
        assignedIds.map((id) => resourceNames.get(id) ?? "").join(" "))) return [];
      if (order.poStartDate) {
        const showAssignments = !reporting && (byCreation || matchesDate(range, order.poStartDate, order.poEndDate ?? order.poStartDate)
          || (register && entries.length > 0));
        if (register && showAssignments && !assignedIds.length) return [{ ...base, resource: "", entries: [] }];
        const entriesByResource = new Map<string, InrEntry[]>();
        for (const entry of entries) {
          const recorded = entriesByResource.get(entry.resourceId);
          if (recorded) recorded.push(entry);
          else entriesByResource.set(entry.resourceId, [entry]);
        }
        const terms = new Map(order.resourceTerms.map((line) => [line.resourceId, line]));
        return assignedIds.flatMap((resourceId) => {
          const recorded = entriesByResource.get(resourceId) ?? [];
          if (!showAssignments && !recorded.length) return [];
          return [{
            ...base, rate: terms.get(resourceId)?.billingRate ?? recorded[0]?.rate, entries: recorded,
            resourceId, resource: resourceNames.get(resourceId) ?? "",
          }];
        });
      }
      const entryRows: OrderRow[] = entries.map((entry) => ({
        ...base, entries: [entry], rate: entry.rate,
        resourceId: entry.resourceId, resource: resourceNames.get(entry.resourceId) ?? "",
      }));
      if (register && (byCreation || range === undefined || entries.length)) {
        const billedResources = new Set(entries.map((entry) => entry.resourceId));
        for (const resourceId of assignedIds) {
          if (!billedResources.has(resourceId)) {
            entryRows.push({ ...base, resourceId, resource: resourceNames.get(resourceId) ?? "", entries: [] });
          }
        }
      }
      if (!entryRows.length && (byCreation || range === undefined)) return [{ ...base, resource: "", entries: [] }];
      return entryRows;
    })
    .filter(
      (row) =>
        selectedOrder || ((!reporting || row.entries.length > 0) &&
          (poLevelSearch || matches(query, row.number, row.company, row.project, row.resource, row.location))),
    );
  const rows = register ? groupRegisterRows(assignmentRows) : assignmentRows;
  const removingOrder = allOrders.find(
    (order) => order.id === remove?.orderId,
  );
  const entryLabel = (entry: InrEntry) =>
    (resourceNames.get(entry.resourceId) ?? "") + " · " +
    (entry.poStartDate && entry.poEndDate
      ? dateLabel(entry.poStartDate) + " – " + dateLabel(entry.poEndDate)
      : monthLabel(entry.month));
  const showClassic = !selectedOrder && tableView === "classic";
  const reports = report ? companyReports(rows, sort, report, resourceNames, assigneesByOrder, resourceReport ? resourceFilters : undefined) : undefined;
  const tableKey = JSON.stringify([target, report, companyIds, projectIds, resourceFilters, multipleResources, dateBasis, dateFilter, query, sort, tableView]);
  const reportSortColumns = layout && (layout.columns.some(({ key }) => key === "period")
    ? layout.columns : [...layout.columns, { key: "period" as const, label: "Date" }]);
  const sortOptions = makeSortOptions(reportSortColumns ??
    orderTableColumns(showClassic ? "classic" : "grouped").map((key) => ({ key, label: sortColumns[key] })),
    layout?.columns.find(({ key }) => key === "period")?.label ?? (showClassic ? "Billing month" : "PO period"));
  const billingEntries = reports ? reports.flatMap(table => table.entries) : rows.flatMap(row => row.entries);
  const estimatedCount = billingEntries.filter((entry) => entry.periodEstimate).length;
  const totals = reports?.length === 1 ? reports[0].totals : collect(billingEntries);
  const cards = registerSummaryMetrics(rows.length, totals, reporting);
  const companyFilterChanged = singleCompanyReport ? reportCompanyId !== defaultCompanyId : companyIds.length > 0;
  const hasFilters = !!query || companyFilterChanged || projectIds.length > 0 || dateFilter.mode !== "all" || byCreation || sharedOnly ||
    (resourceReport && (resourceFilters.companyCount !== "all" || resourceFilters.profitability !== "all")) ||
    sort.key !== initialSort.key || sort.direction !== initialSort.direction;
  function resetFilters() {
    setQuery("");
    setCompanies([]);
    setProjects([]);
    setResourceFilters(allResourceResults);
    setBillingFilter({ ...billingFilter, mode: "all" });
    setCreationFilter(initialDateFilter());
    setDateBasis("billing");
    setMultipleResources(false);
    setSort(initialSort);
    setExportError("");
  }
  async function downloadExcel() {
    setExporting(true);
    setExportError("");
    try {
      const { exportOrderRegister, exportCompanyReports } = await import("./export-order-register");
      const dates = !range ? "All dates" : dateFilter.mode === "year" || dateFilter.mode === "this-year"
        ? range.start.slice(0, 4) : dateFilter.mode === "month" || dateFilter.mode === "last-month"
          ? monthLabel(range.start.slice(0, 7)) : dateLabel(range.start) + " – " + dateLabel(range.end);
      const selection: [string, string][] = [
        ["View", tableView === "grouped" ? "Grouped" : "Classic"],
        ["Date basis", byCreation ? "PO creation date" : "Billing period"],
        ["Period", dates],
        ["Sort by", sortOptions.find(option => option.sort.key === sort.key && option.sort.direction === sort.direction)?.label ?? sortColumns[sort.key]],
        ["Company", companyIds.map(id => companiesById.get(id)?.name).join(", ") || "All companies"],
        ["Project", projectIds.map(id => projectNames.get(id)).join(", ") || "All projects"],
      ];
      if (register) selection.push(["PO type", sharedOnly ? "Multiple resources" : "All POs"]);
      if (resourceReport) selection.push(
        ["Company count", companyCountOptions.find(option => option.value === resourceFilters.companyCount)!.label],
        ["Profitability", profitabilityOptions.find(option => option.value === resourceFilters.profitability)!.label],
      );
      if (query.trim()) selection.push(["Search", query]);
      if (estimatedCount) selection.push(["Estimated billing entries", String(estimatedCount)]);
      const summary = { cards, selection };
      if (report && reports) await exportCompanyReports(reports, tableView, report, highlightUnbilled, summary);
      else await exportOrderRegister(rows, sort, tableView, highlightUnbilled, summary);
    } catch {
      setExportError("Could not export to Excel. Try again.");
    } finally {
      setExporting(false);
    }
  }
  const changeSort = (key: SortKey) => setSort({
    key,
    direction: sort.key === key && sort.direction === "ascending" ? "descending" : "ascending",
  });
  const openResource = (id: string) => navigate("resources", id);
  const openOrder = (id: string) => navigate(view, id);
  const highlightControl = <HighlightRows checked={highlightUnbilled} onChange={setHighlightUnbilled} />;
  const dateControl = <DateFilter key={byCreation ? "creation" : "billing"} value={dateFilter}
    onChange={byCreation ? setCreationFilter : setBillingFilter} dates={dateOptions} />;
  const sortControl = (
    <SelectMenu
      variant="filter"
      label="Sort by"
      value={sort.key + "-" + sort.direction}
      selectedCaption={reporting && sort.key === "period" ? (sort.direction === "ascending" ? "Oldest first" : "Newest first") : undefined}
      options={sortOptions}
      onChange={(value) => {
        const chosen = sortOptions.find((option) => option.value === value);
        if (chosen) setSort(chosen.sort);
      }}
    />
  );
  const registerFilters = !selectedOrder && (
    <div className="inr-register-filters">
      <SearchBox
        value={query}
        onChange={setQuery}
        placeholder={reporting ? "Search report records" : "Search purchase orders"}
      />
      {singleCompanyReport ? <SelectMenu
        variant="filter"
        label="Company"
        value={reportCompanyId}
        disabled={!data.companies.length}
        options={data.companies.length
          ? data.companies.map(({ id, name }) => ({ value: id, label: name }))
          : [{ value: "", label: "No companies" }]}
        onChange={(id) => {
          setCompanies([id]);
          setProjects([]);
        }}
      /> : <OrderFilterMenu
        label="Filter companies" allLabel="All companies" plural="companies"
        selected={companyIds} options={data.companies}
        onChange={(ids) => {
          setCompanies(ids);
          if (ids.length) {
            const allowed = new Set(data.projects.filter((project) => ids.includes(project.companyId)).map((project) => project.id));
            setProjects((current) => current.filter((id) => allowed.has(id)));
          }
        }}
      />}
      {projectsInScope.length > 0 && <OrderFilterMenu
        label="Filter projects" allLabel="All projects" plural="projects"
        selected={projectIds} onChange={setProjects}
        options={projectsInScope.map((project) => ({
          id: project.id,
          name: [project.name, companyIds.length !== 1 && companiesById.get(project.companyId)?.name].filter(Boolean).join(" · "),
        }))}
      />}
      {register && <>
        <SelectMenu variant="filter" label="PO resources" icon={<UsersRound size={15} aria-hidden="true" />}
          value={sharedOnly ? "multiple" : "all"}
          options={[{ value: "all", label: "All POs" }, { value: "multiple", label: "Multiple resources" }]}
          onChange={(value) => setMultipleResources(value === "multiple")} />
        <SelectMenu variant="filter" label="Filter dates by" value={dateBasis}
          options={[{ value: "billing", label: "Billing period" }, { value: "creation", label: "PO creation date" }]}
          onChange={setDateBasis} />
      </>}
      {dateControl}
      {resourceReport && <>
        <SelectMenu variant="filter" label="Company count" value={resourceFilters.companyCount}
          selectedCaption={resourceFilters.companyCount === "all" ? "Company count" : undefined}
          options={companyCountOptions} onChange={value => setResourceFilters(current => ({
            ...current, companyCount: value as ResourceResultFilters["companyCount"],
          }))} />
        <SelectMenu variant="filter" label="Profitability" value={resourceFilters.profitability}
          selectedCaption={resourceFilters.profitability === "all" ? "Profitability" : undefined}
          options={profitabilityOptions} onChange={value => setResourceFilters(current => ({
            ...current, profitability: value as ResourceResultFilters["profitability"],
          }))} />
      </>}
      {sortControl}
      <div className="inr-register-display">
        {highlightControl}
        <div className="inr-view-toggle" role="group" aria-label={reporting ? "Company report view" : "Register view"}>
          <button type="button" aria-pressed={tableView === "grouped"} onClick={() => selectTableView("grouped")}>Grouped</button>
          <button type="button" aria-pressed={tableView === "classic"} onClick={() => selectTableView("classic")}>Classic</button>
        </div>
      </div>
      {exportError && <span className="inr-export-error" role="alert">{exportError}</span>}
    </div>
  );

  return (
    <>
      {selectedOrder && (
        <div>
          <button className="inr-order-back" onClick={() => navigate(view)}>
            <ArrowLeft size={16} aria-hidden="true" /> All purchase orders
          </button>
        </div>
      )}
      <Title
        title={selectedOrder?.number ?? pageTitle}
        subtitle={
          selectedOrder
            ? [
                companiesById.get(selectedOrder.companyId)?.name,
                selectedProject?.name,
                selectedOrder.poStartDate && selectedOrder.poEndDate
                  ? dateLabel(selectedOrder.poStartDate) + " – " + dateLabel(selectedOrder.poEndDate)
                  : null,
                "INR",
              ].filter(Boolean).join(" · ")
            : undefined
        }
        actions={
          selectedOrder ? (
            <>
              {(hasOrderPeriod || monthlyOrder || managedEntry) && (
                <button
                  className="wp-btn primary"
                  onClick={() => navigate(view, selectedOrder.id + (
                    hasOrderPeriod || monthlyOrder ? "/edit-order" : "/edit/" + managedEntry!.id
                  ))}
                >
                  <Pencil size={15} /> Edit
                </button>
              )}
              {!hasOrderPeriod && canAddPeriod && !managedEntry && (
                <button
                  className="wp-btn"
                  onClick={() => navigate(view, selectedOrder.id + "/add")}
                >
                  <Plus size={16} /> Add resource
                </button>
              )}
              <button
                className="wp-btn inr-delete"
                onClick={() => setRemove({ orderId: selectedOrder.id })}
              >
                <Trash2 size={15} /> Delete order
              </button>
            </>
          ) : (
            <>
              <button type="button" className="wp-btn" disabled={!hasFilters} onClick={resetFilters}>
                <RotateCcw size={14} aria-hidden="true" /> Reset filters
              </button>
              <button type="button" className="wp-btn inr-export-excel" disabled={!(reports ?? rows).length || exporting} onClick={downloadExcel}>
                <Download size={15} aria-hidden="true" /> {exporting ? "Exporting…" : "Export Excel"}
              </button>
              {!reporting && <button
                type="button"
                className="wp-btn primary inr-register-new"
                aria-label="New purchase order"
                title="New purchase order"
                onClick={() => navigate(view, newOrderCompany ? "new/" + newOrderCompany + (onlyProject ? "/" + onlyProject.id : "") : "new")}
              >
                <Plus size={17} aria-hidden="true" /> <span>New purchase order</span>
              </button>}
            </>
          )
        }
      />
      {!selectedOrder && <InrRegisterSummary cards={cards} reporting={reporting} />}
      <Panel
        className={selectedOrder ? "" : reporting ? "inr-register-panel company-report-panel" : "inr-register-panel"}
        title={selectedOrder ? hasOrderPeriod ? "Assigned resources" : "Resource entries"
          : report === "po-summary" || singleCompanyReport ? "Purchase orders" : reporting ? "Resources" : undefined}
        beforeTitle={sidebarToggle}
        aside={selectedOrder && managedEntry && (hasOrderPeriod || monthlyOrder || selectedEntries.length > 1) ? (
          <div className="wp-actions">
            {selectedEntries.length > 1 && <SelectMenu
              variant="filter"
              label={hasOrderPeriod ? "Billing entry" : "Entry to edit or delete"}
              value={managedEntry.id}
              onChange={setManagedEntryId}
              options={selectedEntries.map((entry) => ({ value: entry.id, label: entryLabel(entry) }))}
            />}
            {(monthlyOrder || hasOrderPeriod) && <button className="wp-btn" onClick={() => navigate(view, selectedOrder.id + "/edit/" + managedEntry.id)}>
              <Pencil size={15} /> {hasOrderPeriod ? "Edit billing entry" : "Edit entry"}
            </button>}
            {!hasOrderPeriod && <button className="wp-btn inr-delete" onClick={() => setRemove({ orderId: selectedOrder.id, entry: managedEntry })}>
              <Trash2 size={15} /> Delete entry
            </button>}
          </div>
        ) : registerFilters}
      >
        {selectedOrder && <div className="inr-register-filters">{dateControl}{sortControl}{highlightControl}</div>}
        {estimatedCount > 0 && <p className="inr-estimate-note" role="status">
          {estimatedCount} {estimatedCount === 1 ? "entry is" : "entries are"} estimated by covered days in the selected period.
        </p>}
        {report && reports ? <CompanyReportTable pageResetKey={tableKey}
          reports={reports} report={report} view={tableView} sort={sort}
          company={reportCompanyName ? { name: reportCompanyName, style: hueStyle(hues, reportCompanyId) } : undefined}
          onSort={changeSort} openOrder={openOrder} openResource={openResource} highlightUnbilled={highlightUnbilled} /> : showClassic ? <InrClassicOrderTable pageResetKey={tableKey}
          rows={rows}
          sort={sort}
          onSort={changeSort}
          openOrder={openOrder}
          openResource={openResource}
          highlightUnbilled={highlightUnbilled}
        /> : <InrOrderTable pageResetKey={tableKey}
          rows={rows}
          sort={sort}
          onSort={changeSort}
          openOrder={selectedOrder ? undefined : openOrder}
          openResource={openResource}
          highlightUnbilled={highlightUnbilled}
        />}
      </Panel>
      {selectedOrder && (
        <div id="inr-po-documents">
          <OrderAttachments
            orderId={selectedOrder.id}
            refresh={refresh}
            data={{
              ...data,
              orders: allOrders,
              documents: allDocuments,
            }}
          />
        </div>
      )}
      {selectedOrder && monthlyOrder && action === "edit-order" && (
        <OrderForm id={selectedOrder.id} data={data} refresh={refresh}
          onClose={() => navigate(view, selectedOrder.id, { replace: true })} />
      )}
      {selectedOrder && ((hasOrderPeriod && hasActiveAssignee && action === "add") ||
        ((hasOrderPeriod || monthlyOrder) && action === "edit" && formEntry)) && (
        <ProjectBillingForm order={selectedOrder} entry={formEntry} data={data} refresh={refresh} monthlyOrder={monthlyOrder}
          onClose={() => navigate(view, selectedOrder.id, { replace: true })} focusRemark={field === "remark"} />
      )}
      {remove && removingOrder && (
        <ProtectedDelete
          action={remove.entry ? "deleteEntry" : "deleteOrder"}
          id={remove.entry?.id ?? removingOrder.id}
          label={remove.entry ? entryLabel(remove.entry) : removingOrder.number}
          poNumber={removingOrder.number}
          description={
            remove.entry
              ? "This removes the selected resource’s entry from this PO."
              : "This removes the purchase order, all its resource entries, and its document files."
          }
          refresh={refresh}
          onClose={() => setRemove(null)}
          onDeleted={() => {
            setRemove(null);
            if (!remove.entry) navigate(view);
          }}
        />
      )}
    </>
  );
}
