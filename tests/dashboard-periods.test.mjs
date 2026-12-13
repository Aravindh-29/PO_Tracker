import test from "node:test";
import assert from "node:assert/strict";
import { dashboardCoveredMonths, dashboardEntryCoverage, dashboardMonthSlices, entryMeasures, measureKeys } from "../src/domain/dashboard-periods.ts";
import { initialDateFilter } from "../src/domain/date-filter.ts";

const all = initialDateFilter("2026");
const bill = {
  id: "entry", orderId: "po", resourceId: "resource", companyId: "company", month: "2026-02",
  rate: 10000, costPerDay: 5000, taxRate: 30, workedDays: 89, billedDays: 89,
  unbilledDays: 0, expenses: 0, bonus: 0, bgv: 0, remark: "",
  poStartDate: "2026-02-01", poEndDate: "2026-02-28",
};
const spring = { poStartDate: "2026-02-01", poEndDate: "2026-04-30" };
const filterRange = (start, end) => ({ ...all, mode: "custom", start, end });
const sum = (slices, key) => slices.reduce((total, slice) => total + slice.measures[key], 0);

test("an older period total posted in February contributes exactly once across February to April", () => {
  const coverage = dashboardEntryCoverage(bill, spring);
  assert.deepEqual(coverage, { start: spring.poStartDate, end: spring.poEndDate });
  const slices = dashboardMonthSlices(bill, coverage, all);
  assert.deepEqual(slices.map(s => [s.month, s.measures.billed / 100, s.measures.revenue / 100]), [
    ["2026-02", 28, 280000], ["2026-03", 31, 310000], ["2026-04", 30, 300000],
  ]);
  assert.ok(slices.every(s => s.estimated));
  const full = entryMeasures(bill);
  for (const key of measureKeys) assert.equal(sum(slices, key), full[key], key);
});

test("respect explicit billing months, legacy monthly orders, and billing outside the PO", () => {
  const february = { start: "2026-02-01", end: "2026-02-28" };
  const sparse = { ...bill, workedDays: 5, billedDays: 5 };
  assert.deepEqual(dashboardEntryCoverage(sparse, spring), february);
  assert.deepEqual(dashboardEntryCoverage(bill, spring, 2), february);
  assert.deepEqual(dashboardEntryCoverage(bill, undefined), february);
  assert.deepEqual(dashboardEntryCoverage(bill, { poStartDate: "2026-05-01", poEndDate: "2026-08-01" }), february);
  assert.equal(dashboardMonthSlices(sparse, february, all)[0].estimated, false);

  const explicit = { ...sparse, poStartDate: "2026-02-25", poEndDate: "2026-04-08" };
  assert.deepEqual(dashboardEntryCoverage(explicit, spring, 3), { start: "2026-02-25", end: "2026-04-08" });
  const sparseMonth = { ...sparse, poStartDate: null, poEndDate: null };
  assert.deepEqual(dashboardEntryCoverage(sparseMonth, { ...spring, poStartDate: "2026-02-23" }),
    { start: "2026-02-23", end: "2026-02-28" });
});

test("day-level estimates respect exact PO endpoints, leap days and selected months across years", () => {
  const leap = { ...bill, month: "2023-12", poStartDate: "2023-12-30", poEndDate: "2024-03-02", workedDays: 64, billedDays: 64 };
  const coverage = dashboardEntryCoverage(leap);
  const allSlices = dashboardMonthSlices(leap, coverage, all);
  assert.deepEqual(allSlices.map(s => s.measures.worked / 100), [2, 31, 29, 2]);
  const selected = dashboardMonthSlices(leap, coverage, { ...all, year: "2024", mode: "month", months: ["03", "01"] });
  assert.deepEqual(selected.map(s => s.month), ["2024-01", "2024-03"]);
  const clipped = dashboardMonthSlices(leap, coverage, filterRange("2024-02-29", "2024-03-01"));
  assert.deepEqual(clipped.map(s => [s.start, s.end, s.measures.worked / 100]), [
    ["2024-02-29", "2024-02-29", 1], ["2024-03-01", "2024-03-01", 1],
  ]);
  const single = { ...bill, poStartDate: "2026-02-14", poEndDate: "2026-02-14", workedDays: 1, billedDays: 1 };
  assert.equal(dashboardMonthSlices(single, dashboardEntryCoverage(single), all)[0].measures.revenue, 1000000);
  assert.deepEqual(dashboardMonthSlices(single, dashboardEntryCoverage(single), filterRange("2026-02-01", "2026-02-13")), []);
  assert.deepEqual(dashboardMonthSlices(leap, coverage, filterRange("2025-01-01", "2024-12-31")), []);
  assert.deepEqual([...dashboardCoveredMonths({ start: "9999-11-30", end: "9999-12-31" })], ["9999-11", "9999-12"]);
});

test("explicit coverage distinguishes sparse PO totals and oversized monthly records", () => {
  const sparse = { ...bill, billingCoverage: "po", workedDays: 5, billedDays: 3 };
  assert.equal(dashboardEntryCoverage(sparse, spring, 3).end, "2026-04-30");
  const monthly = { ...bill, billingCoverage: "month" };
  assert.equal(dashboardEntryCoverage(monthly, spring).end, "2026-02-28");
});

test("rounding reconciles fractional days, every deduction and negative profit across arbitrary adjacent selections", () => {
  const fractional = {
    ...bill, workedDays: 3.79, billedDays: 2.03, unbilledDays: 0.11, rate: 101.11, costPerDay: 150.12,
    taxRate: 7.55, expenses: 78.29, bonus: 1.01, bgv: 5.66, poStartDate: "2026-02-26", poEndDate: "2026-03-04",
  };
  const coverage = dashboardEntryCoverage(fractional);
  const full = entryMeasures(fractional);
  const daily = ["02-26", "02-27", "02-28", "03-01", "03-02", "03-03", "03-04"].flatMap(day => {
    const date = "2026-" + day;
    return dashboardMonthSlices(fractional, coverage, filterRange(date, date));
  });
  for (const key of measureKeys) assert.equal(sum(daily, key), full[key], key);
  for (const { measures: m } of daily) {
    assert.equal(m.profit, m.revenue - m.tax - m.cost - m.expenses - m.bonus - m.bgv);
  }
  const monthly = dashboardMonthSlices(fractional, coverage, all);
  for (const slice of monthly)
    for (const key of measureKeys)
      assert.equal(sum(daily.filter(s => s.month === slice.month), key), slice.measures[key], key);
});

test("covered-day money uses the recorded amount even when displayed days round down", () => {
  const entry = { ...bill, billedDays: 1, workedDays: 1, rate: 6000, costPerDay: 0, taxRate: 0 };
  const coverage = { start: "2026-03-01", end: "2026-03-06" };
  const [first] = dashboardMonthSlices(entry, coverage, filterRange(coverage.start, coverage.start));
  assert.equal(first.measures.billed, 17);
  assert.equal(first.measures.profit, 100000);
});
