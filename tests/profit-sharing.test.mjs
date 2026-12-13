import assert from "node:assert/strict";
import test from "node:test";
import { initialDateFilter } from "../src/domain/date-filter.ts";
import { buildProfitSharing } from "../src/domain/profit-sharing.ts";

const allDates = initialDateFilter("2026");
const company = (id, weights) => ({
  id, name: id, shares: weights.map((percentage, index) => ({ id: id + index, name: "Partner " + index, percentage })),
});
const entry = (companyId, month, rate, extra = {}) => ({
  companyId, month, rate, workedDays: 1, billedDays: 1, unbilledDays: 0, costPerDay: 0, taxRate: 0,
  expenses: 0, bgv: 0, bonus: 0, ...extra,
});
const data = {
  companies: [company("A", [50, 50]), company("B", [30, 40, 30]), company("C", []), company("D", [100])],
  orders: [], inrOrders: [],
  entries: [entry("A", "2026-04", 1.01, { workedDays: 1.25, unbilledDays: 0.25 }),
    entry("B", "2026-02", 0, { costPerDay: 0.01 })],
  inrEntries: [entry("A", "2026-01", 0.02), entry("C", "2025-07", 1.24)],
};

test("company profits, costs, unassigned balances and share amounts reconcile to the paise", () => {
  const result = buildProfitSharing(data, "", allDates, "");
  assert.equal(result.netProfit, 2.26);
  assert.equal(result.allocated, 1.02);
  assert.equal(result.unallocated, 1.24);
  assert.equal(result.entryCount, 4);
  assert.equal(result.stakeholderCount, 6);
  assert.equal(result.estimated, false);
  assert.deepEqual(result.companies.map(row => [row.company.id, row.profit, row.amounts, row.unallocated]), [
    ["A", 1.03, [0.52, 0.51], 0], ["B", -0.01, [0, -0.01, 0], 0],
    ["C", 1.24, [], 1.24], ["D", 0, [0], 0],
  ]);
  assert.equal(result.companies[0].gap, 0.25);
});

test("company and date selections apply to balances and each company’s sorting month", () => {
  const year = { ...allDates, mode: "year", year: "2026" };
  const asc = buildProfitSharing(data, "", year, "oldest");
  const desc = buildProfitSharing(data, "", year, "newest");
  assert.deepEqual(asc.companies.map(row => [row.company.id, row.date]), [
    ["A", "2026-01-01"], ["B", "2026-02-01"], ["C", ""], ["D", ""],
  ]);
  assert.deepEqual(desc.companies.map(row => row.date), ["2026-04-30", "2026-02-28", "", ""]);
  const one = buildProfitSharing(data, "A", { ...year, mode: "month", months: ["01", "03"] }, "");
  assert.deepEqual([one.netProfit, one.allocated, one.unallocated, one.entryCount, one.stakeholderCount], [0.02, 0.02, 0, 1, 2]);
  assert.equal(one.companies.length, 1);

  const empty = buildProfitSharing(data, "A", { ...year, mode: "custom", start: "2030-01-01", end: "2030-02-01" }, "");
  assert.deepEqual([empty.entryCount, empty.stakeholderCount, empty.companies[0].amounts], [0, 2, [0, 0]]);
});

test("many stakeholder allocations retain stored order and sum to the company's result", () => {
  const many = company("A", Array(1000).fill(0.1));
  const result = buildProfitSharing({
    companies: [many], orders: [], inrOrders: [], entries: [entry("A", "2026-04", 1000.01)], inrEntries: [],
  }, "", allDates, "");
  const { amounts } = result.companies[0];
  assert.equal(result.stakeholderCount, 1000);
  assert.equal(result.unallocated, 0);
  assert.equal(amounts[0], 1.01);
  assert.ok(amounts.slice(1).every(value => value === 1));
});

test("oldest and newest sharing orders distinguish different days within the same month", () => {
  const sources = {
    ...data, orders: [], inrOrders: [], entries: [], inrEntries: [
      entry("A", "2026-04", 1, { poStartDate: "2026-04-10", poEndDate: "2026-04-15" }),
      entry("B", "2026-04", 1, { poStartDate: "2026-04-03", poEndDate: "2026-04-27" }),
    ],
  };
  const date = { ...allDates, mode: "custom", start: "2026-04-05", end: "2026-04-19" };
  const dates = sort => buildProfitSharing(sources, "", date, sort).companies.slice(0, 2).map(r => [r.company.id, r.date]);
  assert.deepEqual(dates("oldest"), [["B", "2026-04-05"], ["A", "2026-04-10"]]);
  assert.deepEqual(dates("newest"), [["B", "2026-04-19"], ["A", "2026-04-15"]]);
});

const leapOrder = { id: "long", poStartDate: "2027-12-30", poEndDate: "2028-03-02" };
const crossYear = {
  companies: [company("A", [30, 70]), company("B", [])],
  orders: [], inrOrders: [leapOrder], entries: [entry("B", "2025-02", 10)],
  inrEntries: [entry("A", "2027-12", 100, {
    orderId: "long", resourceId: "person", billingCoverage: "po", workedDays: 64, billedDays: 32,
    unbilledDays: 32, costPerDay: 10, taxRate: 10, expenses: 6.4,
  })],
};
const custom = (start, end) => ({ ...allDates, mode: "custom", start, end });

test("partial multi-month and leap-day selections prorate actual PO coverage once before splitting shares", () => {
  const filtered = { ...allDates, mode: "month", year: "2028", months: ["01", "03"] };
  const januaryAndMarch = buildProfitSharing(crossYear, "A", filtered, "oldest");
  assert.deepEqual(januaryAndMarch.availableMonths, ["2027-12", "2028-01", "2028-02", "2028-03"]);
  assert.deepEqual([
    januaryAndMarch.netProfit, januaryAndMarch.companies[0].gap, januaryAndMarch.entryCount,
    januaryAndMarch.companies[0].date, januaryAndMarch.companies[0].estimated, januaryAndMarch.estimated,
  ], [1151.7, 16.5, 1, "2028-01-01", true, true]);
  assert.equal(buildProfitSharing(crossYear, "A", filtered, "newest").companies[0].date, "2028-03-02");

  const twoDays = buildProfitSharing(crossYear, "A", custom("2028-02-29", "2028-03-01"), "");
  assert.deepEqual(twoDays.companies[0].amounts, [20.94, 48.86]);
  assert.deepEqual([twoDays.netProfit, twoDays.companies[0].gap, twoDays.estimated], [69.8, 1, true]);
  const full = buildProfitSharing(crossYear, "A", custom("2027-12-30", "2028-03-02"), "");
  assert.deepEqual([full.netProfit, full.entryCount, full.estimated], [2233.6, 1, false]);
  assert.equal(full.netProfit, buildProfitSharing(crossYear, "A", allDates, "").netProfit);
  assert.equal(buildProfitSharing(crossYear, "A", custom("2028-03-03", "2028-03-31"), "").entryCount, 0);
});

test("historic PO period inference uses all assignment records before applying date filters", () => {
  const old = entry("A", "2027-12", 10, { orderId: "long", resourceId: "person", workedDays: 64, billedDays: 64 });
  const isolated = { ...crossYear, entries: [], inrEntries: [old] };
  const january = { ...allDates, mode: "month", year: "2028", months: ["01"] };
  assert.equal(buildProfitSharing(isolated, "A", january, "").netProfit, 310);
  const monthly = { ...isolated, inrEntries: [old, { ...old, month: "2028-02" }] };
  const skipped = buildProfitSharing(monthly, "A", january, "");
  assert.deepEqual([skipped.entryCount, skipped.netProfit, skipped.estimated, skipped.availableMonths],
    [0, 0, false, ["2027-12", "2028-02"]]);
  const actual = buildProfitSharing(monthly, "A", { ...january, months: ["02"] }, "");
  assert.deepEqual([actual.netProfit, actual.estimated], [640, false]);
});

test("stakeholder payouts use the recorded money prorated by covered days even with fractional billed days", () => {
  const sparse = {
    companies: [company("A", [30, 40, 30])], orders: [], entries: [],
    inrOrders: [{ id: "short", poStartDate: "2026-03-31", poEndDate: "2026-04-02" }],
    inrEntries: [entry("A", "2026-03", 12000, {
      orderId: "short", resourceId: "person", billingCoverage: "po", costPerDay: 3000, taxRate: 10,
    })],
  };
  const march = buildProfitSharing(sparse, "A", custom("2026-03-31", "2026-03-31"), "");
  const april = buildProfitSharing(sparse, "A", custom("2026-04-01", "2026-04-30"), "");
  assert.equal(march.netProfit, 2600);
  assert.equal(april.netProfit, 5200);
  assert.deepEqual(april.companies[0].amounts, [1560, 2080, 1560]);
  assert.equal(march.netProfit + april.netProfit, buildProfitSharing(sparse, "A", allDates, "").netProfit);
});
