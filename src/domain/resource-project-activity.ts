import type { Workspace } from "../server/types";
import { intersectDates } from "./billing-coverage.ts";
import { dashboardEntriesInScope } from "./dashboard.ts";
import { dashboardCoveredMonths, dashboardMonthSlices } from "./dashboard-periods.ts";
import { todayDate, type DateFilterValue, type DateRange } from "./date-filter.ts";

type ActivityData = Pick<Workspace, "companies" | "projects" | "resourceProjects" | "orders" | "inrOrders" | "entries" | "inrEntries">;
type Days = { worked: number; billed: number; unbilled: number };
type ProjectInfo = { id: string; name: string; company: string };
export type ActivityBasis = "Recorded" | "Estimated" | "Mixed" | "No billing";
type OrderActivity = Days & { id: string; number: string; basis: ActivityBasis };
type ProjectActivity = Days & ProjectInfo & { basis: ActivityBasis; orders: OrderActivity[] };
type MonthActivity = Days & { month: string; projects: ProjectActivity[] };
type Bucket = Days & { recorded: boolean; estimated: boolean };

const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
const compareProject = (a: ProjectInfo, b: ProjectInfo) =>
  collator.compare(a.name, b.name) || collator.compare(a.company, b.company) || a.id.localeCompare(b.id);

// All accumulators use hundredths of a day, the same units as dashboardMonthSlices.
function emptyBucket(): Bucket {
  return { worked: 0, billed: 0, unbilled: 0, recorded: false, estimated: false };
}

function addBucket(total: Bucket, part: Bucket) {
  total.worked += part.worked;
  total.billed += part.billed;
  total.unbilled += part.unbilled;
  total.recorded ||= part.recorded;
  total.estimated ||= part.estimated;
}

function dayValues(bucket: Bucket): Days {
  return { worked: bucket.worked / 100, billed: bucket.billed / 100, unbilled: bucket.unbilled / 100 };
}

function basis({ recorded, estimated }: Bucket): ActivityBasis {
  if (estimated) return recorded ? "Mixed" : "Estimated";
  return recorded ? "Recorded" : "No billing";
}

export function buildResourceActivity(
  data: ActivityData, resourceId: string, selectedYear = "", selectedProjectId = "", today = todayDate(),
) {
  const entries = [...data.entries, ...data.inrEntries].filter(entry => entry.resourceId === resourceId);
  const historicalOrders = new Set(entries.map(entry => entry.orderId));
  const companyNames = new Map(data.companies.map(company => [company.id, company.name]));
  const projectById = new Map(data.projects.map(project => [project.id, project]));
  const projectOptions = new Map<string, ProjectInfo>();
  function projectFor(projectId: string | null, companyId: string) {
    const id = projectId || "unassigned:" + companyId;
    let info = projectOptions.get(id);
    if (!info) {
      const project = projectId ? projectById.get(projectId) : undefined;
      info = {
        id, name: project?.name ?? (projectId ? "Unknown project" : "Unassigned project"),
        company: companyNames.get(companyId) ?? "Unknown company",
      };
      projectOptions.set(id, info);
    }
    return info;
  }
  for (const membership of data.resourceProjects) {
    const project = projectById.get(membership.projectId);
    if (membership.resourceId === resourceId && project) projectFor(project.id, project.companyId);
  }

  const currentYear = today.slice(0, 4);
  let firstYear = currentYear, lastYear = currentYear, latestActivityYear = "";
  function includeYears(coverage: DateRange) {
    const first = coverage.start.slice(0, 4), last = coverage.end.slice(0, 4);
    if (first < firstYear) firstYear = first;
    if (last > lastYear) lastYear = last;
    if (last > latestActivityYear) latestActivityYear = last;
  }
  const assignments: { orderId: string; project: ProjectInfo; dates: DateRange }[] = [];
  const orders = [...data.orders, ...data.inrOrders].filter(order => {
    const assigned = order.resourceIds.includes(resourceId) || order.resourceTerms.some(term => term.resourceId === resourceId);
    if (!assigned && !historicalOrders.has(order.id)) return false;
    const project = projectFor(order.projectId, order.companyId);
    if (assigned && order.poStartDate && order.poEndDate && order.poStartDate <= order.poEndDate) {
      const dates = { start: order.poStartDate, end: order.poEndDate };
      assignments.push({ orderId: order.id, project, dates });
      includeYears(dates);
    }
    return true;
  });
  const orderById = new Map(orders.map(order => [order.id, order]));
  let latestBilledYear = "";
  const sources = Array.from(dashboardEntriesInScope({ entries, orders }, { scope: "Global", company: "", users: [] }), ({ entry, coverage }) => {
    const order = orderById.get(entry.orderId);
    const project = projectFor(order?.projectId ?? null, order?.companyId ?? entry.companyId);
    includeYears(coverage);
    const last = coverage.end.slice(0, 4);
    if (last > latestBilledYear) latestBilledYear = last;
    return { entry, coverage, project };
  });
  const years = Array.from({ length: Number(lastYear) - Number(firstYear) + 1 }, (_, index) =>
    String(Number(lastYear) - index).padStart(4, "0"));
  const year = years.includes(selectedYear) ? selectedYear : latestBilledYear || latestActivityYear || currentYear;
  const projectId = projectOptions.has(selectedProjectId) ? selectedProjectId : "";
  const range = { start: year + "-01-01", end: year + "-12-31" };
  const filter: DateFilterValue = { mode: "year", year, months: [], start: "", end: "" };
  const monthBuckets = new Map<string, Map<string, Bucket & { project: ProjectInfo; number: string }>>();
  function orderBucket(month: string, orderId: string, project: ProjectInfo) {
    let groups = monthBuckets.get(month);
    if (!groups) {
      groups = new Map();
      monthBuckets.set(month, groups);
    }
    let bucket = groups.get(orderId);
    if (!bucket) {
      bucket = { ...emptyBucket(), project, number: orderById.get(orderId)?.number ?? "Unknown PO" };
      groups.set(orderId, bucket);
    }
    return bucket;
  }
  for (const { orderId, project, dates } of assignments) {
    const overlap = intersectDates(dates, range);
    if (!overlap || (projectId && project.id !== projectId)) continue;
    // An assigned PO may cover months without a bill. Preserve it for drill-down without inventing worked days.
    for (const month of dashboardCoveredMonths(overlap)) orderBucket(month, orderId, project);
  }
  for (const { entry, coverage, project } of sources) {
    if (projectId && project.id !== projectId) continue;
    for (const slice of dashboardMonthSlices(entry, coverage, filter, range)) {
      addBucket(orderBucket(slice.month, entry.orderId, project), {
        worked: slice.measures.worked, billed: slice.measures.billed, unbilled: slice.measures.gap,
        estimated: slice.estimated, recorded: !slice.estimated,
      });
    }
  }

  const yearTotal = emptyBucket();
  const months: MonthActivity[] = [];
  for (const [month, orderBuckets] of monthBuckets) {
    const monthTotal = emptyBucket();
    const projects = new Map<string, { project: ProjectInfo; total: Bucket; orders: OrderActivity[] }>();
    for (const [id, bucket] of orderBuckets) {
      let group = projects.get(bucket.project.id);
      if (!group) {
        group = { project: bucket.project, total: emptyBucket(), orders: [] };
        projects.set(bucket.project.id, group);
      }
      group.orders.push({ id, number: bucket.number, ...dayValues(bucket), basis: basis(bucket) });
      addBucket(group.total, bucket);
    }
    const breakdown = Array.from(projects.values(), ({ project, total, orders }) => {
      addBucket(monthTotal, total);
      orders.sort((a, b) => collator.compare(a.number, b.number) || a.id.localeCompare(b.id));
      return { ...project, ...dayValues(total), basis: basis(total), orders };
    }).sort(compareProject);
    addBucket(yearTotal, monthTotal);
    months.push({ month, ...dayValues(monthTotal), projects: breakdown });
  }
  return {
    years, year, projects: [...projectOptions.values()].sort(compareProject), projectId,
    totals: dayValues(yearTotal), coverage: yearTotal.worked ? 100 * yearTotal.billed / yearTotal.worked : null,
    months: months.sort((a, b) => a.month.localeCompare(b.month)),
  };
}
