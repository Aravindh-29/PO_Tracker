import test from "node:test";
import assert from "node:assert/strict";
import { buildResourceActivity } from "../src/domain/resource-project-activity.ts";

const companies = [{ id: "c1", name: "Deloitte" }, { id: "c2", name: "Oracle" }];
const projects = [{ id: "p1", companyId: "c1", name: "TNG" }, { id: "p2", companyId: "c2", name: "TNG" }];
const data = (orders, entries, extra = {}) => ({
  companies, projects, resourceProjects: [], orders: [], entries: [], inrOrders: orders, inrEntries: entries, ...extra,
});
const order = (id, start, end, extra = {}) => ({
  id, number: id, companyId: "c1", projectId: "p1", resourceIds: ["one"], resourceTerms: [],
  poStartDate: start, poEndDate: end, ...extra,
});
const bill = (id, orderId, month, workedDays, billedDays, extra = {}) => ({
  id, orderId, companyId: "c1", resourceId: "one", month, workedDays, billedDays, unbilledDays: workedDays - billedDays,
  billingCoverage: "month", rate: 100, costPerDay: 50, taxRate: 20, expenses: 0, bonus: 0, bgv: 0, remark: "", ...extra,
});

test("monthly project and PO days reconcile to Deepu's recorded year across single- and multi-month contracts", () => {
  const workspace = data([
    order("PO-001", "2026-01-01", "2026-01-31"),
    order("PO-002", "2026-02-01", "2026-04-30"),
    order("PO-003", "2026-05-01", "2026-10-31"),
  ], [
    bill("1", "PO-001", "2026-01", 31, 31),
    bill("2", "PO-002", "2026-02", 89, 89, { billingCoverage: null }),
    bill("3", "PO-003", "2026-05", 184, 150, { billingCoverage: "po" }),
  ]);
  const view = buildResourceActivity(workspace, "one", "2026");
  assert.deepEqual(view.totals, { worked: 304, billed: 270, unbilled: 34 });
  assert.equal(view.coverage.toFixed(1), "88.8");
  assert.equal(view.months.length, 10);
  assert.equal(view.months[0].projects[0].basis, "Recorded");
  const may = view.months[4];
  assert.equal(may.month, "2026-05");
  assert.deepEqual(may.projects[0].orders, [{
    id: "PO-003", number: "PO-003", worked: 31, billed: 25.27, unbilled: 5.73, basis: "Estimated",
  }]);
  for (const key of ["worked", "billed", "unbilled"]) {
    assert.equal(view.months.reduce((units, month) => units + Math.round(month[key] * 100), 0), view.totals[key] * 100);
  }
});

test("shared POs are resource-specific, and different projects with identical names can be selected independently", () => {
  const workspace = data([
    order("shared", "2026-03-05", "2026-03-30", { resourceIds: ["one", "two"] }),
    order("second", "2026-03-01", "2026-03-31", { projectId: "p2", companyId: "c2", resourceIds: [] }),
  ], [
    bill("1", "shared", "2026-03", 12, 10), bill("2", "shared", "2026-03", 25, 20, { resourceId: "two" }),
    bill("3", "second", "2026-03", 10, 8, { companyId: "c2" }),
  ]);
  const view = buildResourceActivity(workspace, "one", "2026");
  assert.deepEqual(view.months[0].projects.map(({ company, worked }) => [company, worked]), [["Deloitte", 12], ["Oracle", 10]]);
  assert.deepEqual(view.totals, { worked: 22, billed: 18, unbilled: 4 });
  const project = buildResourceActivity(workspace, "one", "2026", "p2");
  assert.equal(project.projects.length, 2);
  assert.deepEqual(project.totals, { worked: 10, billed: 8, unbilled: 2 });
  assert.equal(project.months[0].projects[0].orders[0].id, "second");
});

test("unbilled day overrides and posted zeroes survive, and PO and undated project assignments contribute no invented work", () => {
  const workspace = data([
    order("old", "2026-01-12", "2026-03-10", { resourceIds: [], resourceTerms: [{ resourceId: "one" }] }),
  ], [bill("1", "old", "2026-01", 5, 4, { unbilledDays: 0 }), bill("2", "old", "2026-03", 0, 0)], {
    resourceProjects: [{ projectId: "p2", resourceId: "one" }],
  });
  const view = buildResourceActivity(workspace, "one", "2026");
  assert.deepEqual(view.totals, { worked: 5, billed: 4, unbilled: 0 });
  assert.deepEqual(view.months.map(m => m.projects[0].orders[0].basis), ["Recorded", "No billing", "Recorded"]);
  const untouched = buildResourceActivity(workspace, "one", "2026", "p2");
  assert.equal(untouched.projectId, "p2");
  assert.equal(untouched.coverage, null);
  assert.deepEqual(untouched.months, []);
});

test("fractional cross-year periods reconcile and mixed and unassigned sources retain their identities", () => {
  const workspace = data([
    order("span", "2025-12-30", "2026-01-02"),
    order("current", null, null), order("unknown-1", null, null, { projectId: null }),
    order("unknown-2", null, null, { projectId: null, companyId: "c2" }),
  ], [bill("1", "span", "2025-12", 3.75, 2.01, { billingCoverage: "po" }),
    bill("2", "current", "2026-01", 1, 1), bill("3", "unknown-1", "2026-01", 1, 1),
    bill("4", "unknown-2", "2026-01", 2, 1, { companyId: "c2" })]);
  const previous = buildResourceActivity(workspace, "one", "2025", "p1");
  const next = buildResourceActivity(workspace, "one", "2026", "p1");
  assert.equal(previous.totals.worked + next.totals.worked, 4.75);
  assert.equal(Math.round((previous.totals.billed + next.totals.billed) * 100), 301);
  assert.equal(next.months[0].projects[0].basis, "Mixed");
  const unassigned = next.projects.filter(p => p.name === "Unassigned project");
  assert.deepEqual(unassigned.map(p => p.company), ["Deloitte", "Oracle"]);
  assert.deepEqual(buildResourceActivity(workspace, "one", "2026", unassigned[1].id).totals, { worked: 2, billed: 1, unbilled: 1 });
});
