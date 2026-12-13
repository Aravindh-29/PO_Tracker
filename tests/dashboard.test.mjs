import test from "node:test";
import assert from "node:assert/strict";
import { buildDashboardModel, dashboardResources, restoreDashboardYear } from "../src/domain/dashboard.ts";
import { initialDateFilter } from "../src/domain/date-filter.ts";

const filters = { scope: "Global", company: "", project: "", users: [], date: initialDateFilter("2027"), dateSort: "" };
const row = {
  id: "a", companyId: "c1", resourceId: "r1", orderId: "p1", month: "2026-12",
  workedDays: 10, billedDays: 8, unbilledDays: 1, rate: 100, costPerDay: 50, taxRate: 10,
  expenses: 12, bonus: 8, bgv: 10, remark: "",
};
const data = {
  companies: [{ id: "c1", name: "Alpha" }, { id: "c2", name: "Beta" }],
  resources: [{ id: "r1", name: "Jay", companyId: "c1" }, { id: "r2", name: "Ali", companyId: "c2" }],
  projects: [{ id: "j1", name: "First", companyId: "c1" }, { id: "j2", name: "Second", companyId: "c2" }],
  resourceProjects: [{ resourceId: "r1", projectId: "j1" }],
  orders: [
    { id: "p1", companyId: "c1", projectId: "j1", number: "PO-1", resourceIds: ["r1"] },
    { id: "p2", companyId: "c2", projectId: "j2", number: "PO-2", resourceIds: ["r2"] },
    { id: "p3", companyId: "c2", projectId: null, number: "PO-3", resourceIds: ["r2"] },
  ],
  entries: [
    row,
    { ...row, id: "b", orderId: "p2", companyId: "c2", month: "2027-02", rate: 200 },
    { ...row, id: "c", orderId: "p2", companyId: "c2", month: "2027-02", resourceId: "r2", billedDays: 0, unbilledDays: 10 },
    { ...row, id: "d", orderId: "p3", companyId: "c2", month: "2027-03", resourceId: "r2", billedDays: 10, unbilledDays: 0 },
  ],
};

test("financial totals reconcile with each chart and use the recorded unbilled days", () => {
  const result = buildDashboardModel(data, filters);
  assert.deepEqual(result.totals, {
    worked: 40, billed: 26, gap: 12, revenue: 3400, cost: 2000, tax: 340, profit: 940,
    unbilled: 1300, expenses: 48, bonus: 32, bgv: 40, extras: 120, deductions: 2460, count: 4,
  });
  assert.deepEqual(result.gaps.map((r) => r.unbilled), [1000, 200, 100]);
  assert.deepEqual(result.series.map((p) => [p.month, p.count]), [["2026-12", 1], ["2027-01", 0], ["2027-02", 2], ["2027-03", 1]]);
  assert.ok(result.projects.some((p) => p.name === "Unassigned project" && p.count === 1));
  for (const groups of [result.series, result.people, result.companies, result.orders, result.projects]) {
    for (const key of Object.keys(result.totals)) {
      assert.equal(groups.reduce((sum, group) => sum + group[key], 0), result.totals[key], key);
    }
  }
});

test("project and company filters use the historical PO assignment, including resources shared between companies", () => {
  assert.deepEqual(dashboardResources(data, "c2", "j2").map((r) => r.id), ["r1", "r2"]);
  const selected = { ...filters, scope: "User", company: "c2", project: "j2", users: ["r1"] };
  const result = buildDashboardModel(data, selected);
  assert.deepEqual(result.rows.map((r) => r.id), ["b"]);
  assert.equal(result.totals.revenue, 1600);
  assert.equal(result.people.length, 1);
  assert.equal(buildDashboardModel(data, { ...selected, company: "c1" }).rows.length, 0);
  const empty = buildDashboardModel(data, { ...selected, scope: "Selected users", users: [] });
  assert.equal(empty.totals.profit, 0);
  assert.deepEqual(empty.series, []);
});

test("date ordering sorts records while chart points stay chronological and respect non-consecutive month selections", () => {
  const selected = { ...filters, date: { ...filters.date, mode: "month", months: ["03", "01", "02"] }, dateSort: "newest" };
  const result = buildDashboardModel(data, selected);
  assert.deepEqual(result.rows.map((r) => r.id), ["d", "b", "c"]);
  assert.deepEqual(result.series.map((p) => p.month), ["2027-01", "2027-02", "2027-03"]);
  const sparse = buildDashboardModel(data, { ...selected, date: { ...selected.date, months: ["03", "01"] } });
  assert.deepEqual(sparse.series.map((p) => p.count), [0, 1]);
  assert.deepEqual(sparse.rows.map((r) => r.id), ["d"]);
  const custom = buildDashboardModel(data, { ...filters, date: { ...filters.date, mode: "custom", start: "2027-02-23", end: "2027-03-01" } });
  assert.deepEqual(custom.rows.map((r) => r.id), ["b", "c", "d"]);
});

test("date sort uses the actual start or end within a month for entities and billing gaps", () => {
  const entries = [
    { ...row, id: "a", orderId: "p1", month: "2027-02", poStartDate: "2027-02-08", poEndDate: "2027-02-15", unbilledDays: 1 },
    { ...row, id: "b", orderId: "p2", month: "2027-02", poStartDate: "2027-02-02", poEndDate: "2027-02-24", unbilledDays: 3 },
    { ...row, id: "c", orderId: "p3", month: "2027-02", poStartDate: "2027-02-17", poEndDate: "2027-02-20", unbilledDays: 2 },
  ];
  const report = sort => buildDashboardModel({ ...data, entries }, { ...filters, dateSort: sort });
  assert.deepEqual(report("oldest").gaps.map(r => r.id), ["b", "a", "c"]);
  assert.deepEqual(report("newest").gaps.map(r => r.id), ["b", "c", "a"]);
  assert.deepEqual(report("oldest").rows.map(r => r.id), ["b", "a", "c"]);
  assert.equal(report("oldest").orders.find(r => r.id === "p2").date, "2027-02-02");
  assert.equal(report("newest").orders.find(r => r.id === "p2").date, "2027-02-24");
});

test("billing gaps include accrued money when allocated unbilled days round to zero", () => {
  const entries = [{ ...row, month: "2026-12", workedDays: 0.01, billedDays: 0, unbilledDays: 0.01, rate: 10000 }];
  const report = buildDashboardModel({ ...data, entries }, { ...filters, date: {
    ...filters.date, mode: "custom", start: "2026-12-01", end: "2026-12-01",
  } });
  assert.equal(report.gaps.length, 1);
  assert.equal(report.gaps[0].gap, 0);
  assert.equal(report.gaps[0].unbilled, 3.23);
});

test("fractional work and finance aggregate in paise and preserve negative profits", () => {
  const entries = [1, 2, 3].map((n) => ({ ...row, id: String(n), rate: 3, costPerDay: 6, workedDays: 0.1, billedDays: 0.1, unbilledDays: 0, taxRate: 0, expenses: 0, bonus: 0, bgv: 0 }));
  const { totals, people, series } = buildDashboardModel({ ...data, entries }, filters);
  assert.equal(totals.revenue, 0.9);
  assert.equal(totals.worked, 0.3);
  assert.equal(totals.profit, -0.9);
  assert.equal(people[0].profit, -0.9);
  assert.equal(series[0].profit, -0.9);
});

test("a cross-year PO contributes to each covered month while the dashboard counts the original bill once", () => {
  const order = { ...data.orders[0], poStartDate: "2026-12-30", poEndDate: "2027-01-02" };
  const bill = { ...row, workedDays: 4, billedDays: 4, unbilledDays: 0,
    expenses: 0, bonus: 0, bgv: 0, poStartDate: order.poStartDate, poEndDate: order.poEndDate };
  const scope = { ...data, orders: [order], entries: [bill] };
  const all = buildDashboardModel(scope, filters);
  assert.equal(all.totals.count, 1);
  assert.equal(all.people[0].count, 1);
  assert.equal(all.orders[0].count, 1);
  assert.deepEqual(all.series.map((p) => [p.month, p.worked, p.profit, p.estimated]),
    [["2026-12", 2, 80, true], ["2027-01", 2, 80, true]]);
  assert.deepEqual(all.availableMonths, ["2026-12", "2027-01"]);
  assert.equal(all.estimated, false);
  assert.equal(all.orders[0].estimated, false);
  assert.ok(all.series.every(point => point.yearEstimated));
  const custom = buildDashboardModel(scope, { ...filters, date: {
    ...filters.date, mode: "custom", start: "2027-01-02", end: "2027-01-02",
  } });
  assert.equal(custom.totals.revenue, 100);
  assert.equal(custom.estimated, true);
  assert.equal(custom.orders[0].estimated, true);
  assert.equal(custom.rows.length, 1);
  assert.deepEqual([custom.rows[0].billingMonth, custom.rows[0].start, custom.rows[0].end, custom.rows[0].worked],
    ["2026-12", "2027-01-02", "2027-01-02", 1]);
  const restored = restoreDashboardYear(scope, { ...filters, date: { ...filters.date, mode: "year", year: "2024" } }, "2026-11-01");
  assert.equal(restored.date.year, "2027");
});

test("refresh repairs a stale year using the selected project's billing history", () => {
  const saved = { ...filters, scope: "Company", company: "c1", project: "j1",
    date: { ...filters.date, mode: "year", year: "2024" }, dateSort: "oldest" };
  const restored = restoreDashboardYear(data, saved, "2027-01-05");
  assert.deepEqual(restored, { ...saved, date: { ...saved.date, year: "2026" } });
  assert.deepEqual(buildDashboardModel(data, restored).rows.map((r) => r.id), ["a"]);
  const emptyYear = { ...saved, date: { ...saved.date, year: "2027" } };
  assert.equal(restoreDashboardYear(data, emptyYear, "2027-01-05"), emptyYear);
  const custom = { ...saved, date: { ...saved.date, mode: "custom", start: "2024-01-01", end: "2024-02-01" } };
  assert.equal(restoreDashboardYear(data, custom, "2027-01-05"), custom);
  assert.deepEqual(buildDashboardModel(data, custom).availableMonths, ["2026-12"]);
  const emptyScope = { ...saved, scope: "Selected users", users: [] };
  assert.equal(restoreDashboardYear(data, emptyScope), emptyScope);
  assert.deepEqual(buildDashboardModel(data, emptyScope).availableMonths, []);
});
