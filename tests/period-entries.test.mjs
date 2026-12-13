import assert from "node:assert/strict";
import test from "node:test";
import { initialDateFilter } from "../src/domain/date-filter.ts";
import { measureKeys } from "../src/domain/dashboard-periods.ts";
import { collectPeriodEntries, periodEntryAmounts, projectPeriodEntries } from "../src/domain/period-entries.ts";

const order = { id: "po", poStartDate: "2026-02-01", poEndDate: "2026-04-30" };
const bill = {
  id: "spring", orderId: "po", resourceId: "deepu", month: "2026-02", billingCoverage: "po",
  workedDays: 89, billedDays: 89, unbilledDays: 0, rate: 10000, costPerDay: 5000,
  taxRate: 30, expenses: 0, bonus: 0, bgv: 0,
};
const month = (...months) => ({ ...initialDateFilter("2026"), mode: "month", months });

test("April shows its 30 covered days and ₹60,000 profit while preserving the original PO billing month", () => {
  const entries = projectPeriodEntries([bill], [order], month("04"));
  assert.equal(entries.length, 1);
  const [april] = entries;
  assert.equal(april.month, "2026-02");
  assert.deepEqual([april.id, april.periodEstimate.start, april.periodEstimate.end], ["spring", "2026-04-01", "2026-04-30"]);
  assert.deepEqual(collectPeriodEntries(entries), {
    worked: 30, billed: 30, gap: 0, revenue: 300000, cost: 150000, tax: 90000,
    expenses: 0, bonus: 0, bgv: 0, unbilled: 0, profit: 60000,
  });
  assert.equal(bill.billedDays, 89);
});

test("a monthly actual on the same PO stays in its own month and its full value remains recorded", () => {
  const monthly = { ...bill, id: "monthly", resourceId: "second", billingCoverage: "month", workedDays: 5, billedDays: 5 };
  assert.deepEqual(projectPeriodEntries([bill, monthly], [order], month("04")).map((row) => row.id), ["spring"]);
  const feb = projectPeriodEntries([bill, monthly], [order], month("02"));
  assert.equal(feb[1], monthly);
  assert.equal(collectPeriodEntries(feb).profit, 56000 + 10000);
  const full = projectPeriodEntries([bill], [order], month("02", "03", "04"));
  assert.equal(full[0], bill);
  const nonAdjacent = projectPeriodEntries([bill], [order], month("02", "04"));
  assert.equal(nonAdjacent.length, 1);
  assert.deepEqual(nonAdjacent[0].periodEstimate.months, ["2026-02", "2026-04"]);
  assert.equal(collectPeriodEntries(nonAdjacent).profit, 116000);
});

test("row projections retain every paise from the source across separate date filters", () => {
  const entry = { ...bill, workedDays: 7.75, billedDays: 6.12, unbilledDays: 1.63, rate: 501.14, costPerDay: 432.06, expenses: 12.33, taxRate: 18.25 };
  const slices = ["02", "03", "04"].flatMap((key) => projectPeriodEntries([entry], [order], month(key)));
  assert.deepEqual(collectPeriodEntries(slices), collectPeriodEntries([entry]));
  for (const slice of slices) {
    const amounts = periodEntryAmounts(slice);
    for (const key of measureKeys) assert.equal(amounts[key], slice.periodEstimate.measures[key] / 100);
  }
});
