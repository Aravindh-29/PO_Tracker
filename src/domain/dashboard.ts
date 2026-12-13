import type { Entry, PurchaseOrder, Workspace } from "../server/types";
import { compareDates, dateRange, todayDate, type DateFilterValue, type DateSort } from "./date-filter.ts";
import { coversFullBillingPeriod, dashboardCoveredMonths, dashboardEntryCoverage, dashboardMonthSlices, measureKeys, type Measures } from "./dashboard-periods.ts";

export type DashboardScope = "Global" | "Company" | "User" | "Selected users";
export type DashboardFilters = {
  scope: DashboardScope;
  company: string;
  project?: string;
  users: string[];
  date: DateFilterValue;
  dateSort: DateSort | "";
};

type Bucket = { measures: Measures; count: number; date: string; estimated: boolean };
export type DashboardTotals = Measures & { count: number; extras: number; deductions: number };
export type DashboardEntity = DashboardTotals & { id: string; name: string; date: string; estimated: boolean };
export type DashboardMonth = DashboardTotals & { month: string; estimated: boolean };
export type DashboardRow = DashboardMonth & Pick<Entry, "id" | "companyId" | "resourceId" | "orderId"> & {
  billingMonth: string; start: string; end: string;
};
type Data = Pick<Workspace, "entries" | "orders" | "resources" | "companies" | "projects" | "resourceProjects">;

// The caller supplies the combined monthly and date-range orders and entries.
export function dashboardResources(data: Data, company: string, project = "") {
  const projects = new Set(data.projects.filter((p) =>
    (!company || p.companyId === company) && (!project || p.id === project),
  ).map((p) => p.id));
  const assigned = new Set(data.resourceProjects.filter((line) => projects.has(line.projectId)).map((line) => line.resourceId));
  const historical = new Set<string>();
  const orders = data.orders.filter((order) =>
    (!company || order.companyId === company) && (!project || order.projectId === project),
  );
  const orderIds = new Set(orders.map((order) => order.id));
  for (const order of orders) {
    for (const id of order.resourceIds) historical.add(id);
    for (const term of order.resourceTerms ?? []) historical.add(term.resourceId);
  }
  for (const entry of data.entries) {
    if ((!company || entry.companyId === company) && (!project || orderIds.has(entry.orderId))) historical.add(entry.resourceId);
  }
  return data.resources.filter((r) => historical.has(r.id) ||
    (!r.archivedAt && (assigned.has(r.id) || (!project && (!company || r.companyId === company)))));
}

function emptyBucket(): Bucket {
  return {
    measures: { worked: 0, billed: 0, gap: 0, revenue: 0, cost: 0, tax: 0, expenses: 0, bonus: 0, bgv: 0, unbilled: 0, profit: 0 },
    count: 0, date: "", estimated: false,
  };
}

function bucketFor(group: Map<string, Bucket>, id: string) {
  let bucket = group.get(id);
  if (!bucket) {
    bucket = emptyBucket();
    group.set(id, bucket);
  }
  return bucket;
}

function finish(bucket: Pick<Bucket, "measures" | "count">): DashboardTotals {
  // Accumulators hold integer paise or hundredths of a day.
  const values = { ...bucket.measures };
  for (const key of measureKeys) values[key] /= 100;
  const extras = bucket.measures.expenses + bucket.measures.bonus + bucket.measures.bgv;
  return { ...values, count: bucket.count, extras: extras / 100, deductions: (bucket.measures.cost + bucket.measures.tax + extras) / 100 };
}

function addMeasures(bucket: Bucket, values: Measures, date: string, sort: DateSort, estimated: boolean) {
  if (compareDates(date, bucket.date, sort) < 0) bucket.date = date;
  bucket.estimated ||= estimated;
  for (const key of measureKeys) bucket.measures[key] += values[key];
}

function groupResults(buckets: Map<string, Bucket>, entities: { id: string; name: string }[]): DashboardEntity[] {
  const names = new Map(entities.map((entity) => [entity.id, entity.name]));
  return Array.from(buckets, ([id, bucket]) => ({ id, name: names.get(id) || id, date: bucket.date, estimated: bucket.estimated, ...finish(bucket) }))
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function chartMonths(buckets: Map<string, Bucket>, filter: DateFilterValue, estimatedYears: Set<string>) {
  if (!buckets.size) return [];
  let months: string[];
  if (filter.mode === "month" && filter.months.length) {
    months = [...new Set(filter.months)].sort().map((month) => filter.year + "-" + month);
  } else {
    const recorded = [...buckets.keys()].sort();
    const toIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
    const end = toIndex(recorded[recorded.length - 1]);
    months = [];
    for (let index = toIndex(recorded[0]); index <= end; index++) {
      const key = String(Math.floor(index / 12)).padStart(4, "0") + "-" + String(index % 12 + 1).padStart(2, "0");
      months.push(key);
    }
  }
  return months.map((month) => {
    const bucket = buckets.get(month) ?? emptyBucket();
    return { month, estimated: bucket.estimated, yearEstimated: estimatedYears.has(month.slice(0, 4)), ...finish(bucket) };
  });
}

export function* dashboardEntriesInScope<T extends Entry>(
  data: { entries: readonly T[]; orders: readonly PurchaseOrder[] },
  filters: Pick<DashboardFilters, "company" | "project" | "scope" | "users">,
) {
  const selectedUsers = new Set(filters.users);
  const restrictUsers = filters.scope === "User" || filters.scope === "Selected users";
  const orderById = new Map(data.orders.map((order) => [order.id, order]));
  const counts = new Map<string, number>();
  for (const entry of data.entries) {
    const key = entry.orderId + "/" + entry.resourceId;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const entry of data.entries) {
    if (filters.company && entry.companyId !== filters.company) continue;
    if (restrictUsers && !selectedUsers.has(entry.resourceId)) continue;
    const order = orderById.get(entry.orderId);
    const projectId = order?.projectId ?? "";
    if (!filters.project || filters.project === projectId) {
      const coverage = dashboardEntryCoverage(entry, order, counts.get(entry.orderId + "/" + entry.resourceId));
      yield { entry, projectId, coverage };
    }
  }
}

export function dashboardYears(data: Data, filters: DashboardFilters) {
  let first = "", last = "";
  for (const { coverage } of dashboardEntriesInScope(data, filters)) {
    const start = coverage.start.slice(0, 4), end = coverage.end.slice(0, 4);
    if (!first || start < first) first = start;
    if (end > last) last = end;
  }
  return { first, last };
}

export function restoreDashboardYear(data: Data, filters: DashboardFilters, today = todayDate()): DashboardFilters {
  const { date } = filters;
  if (date.mode !== "year" && date.mode !== "month") return filters;
  const { first, last } = dashboardYears(data, filters);
  // Keep every year the date picker normally offers, including empty years between records and today.
  const current = today.slice(0, 4);
  if (!last || (date.year >= (first < current ? first : current) && date.year <= (last > current ? last : current))) {
    return filters;
  }
  return { ...filters, date: { ...date, year: last } };
}

export function buildDashboardModel(data: Data, filters: DashboardFilters) {
  const range = dateRange(filters.date);
  const total = emptyBucket();
  const availableMonths = new Set<string>();
  const estimatedYears = new Set<string>();
  const monthly = new Map<string, Bucket>(), byCompany = new Map<string, Bucket>(),
    byProject = new Map<string, Bucket>(), byOrder = new Map<string, Bucket>(), byResource = new Map<string, Bucket>();
  const rows: DashboardRow[] = [];
  const sort = filters.dateSort || "newest";
  for (const { entry, projectId, coverage } of dashboardEntriesInScope(data, filters)) {
    for (const month of dashboardCoveredMonths(coverage)) availableMonths.add(month);
    const slices = dashboardMonthSlices(entry, coverage, filters.date, range);
    if (!slices.length) continue;
    const partial = !coversFullBillingPeriod(coverage, filters.date, range);
    const partialYear = partial || coverage.start.slice(0, 4) !== coverage.end.slice(0, 4);
    const groups = [
      total, bucketFor(byCompany, entry.companyId),
      bucketFor(byProject, projectId), bucketFor(byOrder, entry.orderId), bucketFor(byResource, entry.resourceId),
    ];
    // Each group counts the source billing entry once, even when it spans several months.
    for (const group of groups) group.count++;
    for (const { month, start, end, measures, estimated } of slices) {
      const period = bucketFor(monthly, month);
      period.count++;
      const boundary = sort === "oldest" ? start : end;
      addMeasures(period, measures, boundary, sort, estimated);
      if (partialYear) estimatedYears.add(month.slice(0, 4));
      for (const group of groups) addMeasures(group, measures, boundary, sort, partial);
      rows.push({
        id: entry.id, companyId: entry.companyId, orderId: entry.orderId, resourceId: entry.resourceId,
        billingMonth: entry.month, month, start, end, estimated,
        ...finish({ measures, count: 1 }),
      });
    }
  }
  if (filters.dateSort) {
    const dateKey = sort === "oldest" ? "start" : "end";
    rows.sort((a, b) => compareDates(a[dateKey], b[dateKey], sort) || a.id.localeCompare(b.id));
  }
  const gaps = rows.filter(r => r.gap > 0 || r.unbilled > 0);
  if (!filters.dateSort) gaps.sort((a, b) => b.unbilled - a.unbilled || b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
  return {
    rows, gaps, availableMonths: [...availableMonths].sort(), totals: finish(total), estimated: total.estimated,
    series: chartMonths(monthly, filters.date, estimatedYears),
    companies: groupResults(byCompany, data.companies), people: groupResults(byResource, data.resources),
    projects: groupResults(byProject, [...data.projects, { id: "", name: "Unassigned project" }]),
    orders: groupResults(byOrder, data.orders.map((order) => ({ id: order.id, name: order.number }))),
  };
}
