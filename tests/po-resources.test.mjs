import assert from "node:assert/strict";
import test from "node:test";
import { initialDateFilter } from "../src/domain/date-filter.ts";
import { projectPeriodEntries } from "../src/domain/period-entries.ts";
import { poResourceDetails } from "../src/domain/po-resources.ts";

const order = {
  id: "po", poStartDate: "2026-11-01", poEndDate: "2026-12-31",
  resourceIds: ["k", "p"], authorisedDaysByResource: { k: 61, p: 61 },
  resourceTerms: [{ resourceId: "k", billingRate: 15000 }, { resourceId: "p", billingRate: 14999.87 }],
};
const names = new Map([["k", "Kishore"], ["p", "Priyanka"]]);
const bill = {
  id: "k-nov", resourceId: "k", orderId: "po", month: "2026-11", workedDays: 25, billedDays: 20, unbilledDays: 5,
  rate: 15000, costPerDay: 10000, taxRate: 30, expenses: 0, bonus: 0, bgv: 0, remark: "Expected PO",
};

test("resource details keep recorded rates and preserve individual billing for a shared PO", () => {
  const second = { ...bill, id: "p-nov", resourceId: "p", workedDays: 35, unbilledDays: 15, rate: 14999.87, costPerDay: 5000 };
  const details = poResourceDetails(order, [bill, second], names);
  assert.deepEqual(details.map(r => [r.name, r.worked, r.billed, r.gap, r.revenue, r.cost, r.authorisedDays]), [
    ["Kishore", 25, 20, 5, 300000, 250000, 61], ["Priyanka", 35, 20, 15, 299997.4, 175000, 61],
  ]);
  assert.deepEqual(details.map(r => [r.rate, r.rateVaries]), [[15000, false], [14999.87, false]]);
});

test("legacy bills across months group by resource ID, retaining mixed rates and unbilled assignments", () => {
  const next = { ...bill, id: "k-dec", month: "2026-12", rate: 10000 };
  const historic = { ...bill, id: "removed-nov", resourceId: "removed" };
  const historyNames = new Map([...names, ["removed", "Kishore"]]);
  const details = poResourceDetails(order, [bill, next, historic], historyNames);
  assert.deepEqual(details.map(r => r.id), ["k", "removed", "p"]);
  assert.deepEqual([details[0].rateVaries, details[0].rate, details[0].revenue, details[0].authorisedDays, details[0].remarks],
    [true, undefined, 500000, 61, ["Expected PO"]]);
  assert.deepEqual([details[2].rate, details[2].worked, details[2].revenue], [14999.87, 0, 0]);
  assert.deepEqual(poResourceDetails(order, [historic], historyNames, []).map(r => r.id), ["removed"]);
});

test("PO resource metrics use the projected money to the paise for a partial billing period", () => {
  const sparse = { ...bill, billingCoverage: "po", workedDays: 1, billedDays: 1, unbilledDays: 0, rate: 10001 };
  const filter = { ...initialDateFilter("2026"), mode: "month", months: ["12"] };
  const selected = projectPeriodEntries([sparse], [order], filter);
  const [detail] = poResourceDetails(order, selected, names);
  assert.equal(detail.estimated, true);
  assert.equal(detail.revenue, selected[0].periodEstimate.measures.revenue / 100);
  assert.notEqual(detail.revenue, detail.billed * detail.rate);
  assert.equal(detail.worked, selected[0].workedDays);
});
