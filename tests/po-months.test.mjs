import assert from "node:assert/strict";
import test from "node:test";
import { billingMonthCoverage, combinedPoCoverage, coveredMonthsByYear, poCoverageByOrder, poMonthCoverage } from "../src/domain/po-months.ts";

const period = (poStartDate, poEndDate) => ({ poStartDate, poEndDate });
const noPeriod = period(null, null);
const billed = (month, dates = noPeriod) => ({ ...dates, month });

test("a shared PO lists each posting month once and preserves gaps and contract dates", () => {
  const contract = poMonthCoverage({ id: "shared", number: "PO-105", ...period("2026-11-10", "2027-04-20") }, []);
  const posted = billingMonthCoverage([billed("2027-02"), billed("2026-11"), billed("2027-02")], contract.periods);
  assert.deepEqual([posted.first, posted.last, posted.count], ["2026-11", "2027-02", 2]);
  assert.deepEqual(coveredMonthsByYear(posted), [
    { year: "2026", months: ["Nov"] }, { year: "2027", months: ["Feb"] },
  ]);
  assert.deepEqual(posted.periods, contract.periods);
});

test("PO start and end determine coverage even with billing in just one month", () => {
  assert.equal(poMonthCoverage(period("2026-01-15", "2026-01-15"), []).label, "Jan 2026");
  const result = poMonthCoverage(period("2026-02-28", "2026-04-01"), [billed("2026-02"), billed("2027-01")]);
  assert.equal(result.count, 3);
  assert.equal(result.label, "Feb, Mar, Apr 2026");
  assert.equal(result.exportLabel, result.label);
  assert.deepEqual([result.first, result.last], ["2026-02", "2026-04"]);
});

test("short cross-year labels identify both years and four months switch to a range", () => {
  const short = poMonthCoverage(period("2026-12-31", "2027-02-01"), []);
  assert.equal(short.label, "Dec 2026, Jan, Feb 2027");
  const long = poMonthCoverage(period("2026-12-31", "2027-03-01"), []);
  assert.equal(long.label, "Dec 2026–Mar 2027");
  assert.deepEqual(coveredMonthsByYear(long), [
    { year: "2026", months: ["Dec"] },
    { year: "2027", months: ["Jan", "Feb", "Mar"] },
  ]);
});

test("an annual PO presents one range and expands to all twelve distinct months", () => {
  const coverage = poMonthCoverage(period("2028-01-01", "2028-12-31"), []);
  assert.equal(coverage.count, 12);
  assert.equal(coverage.label, "Jan–Dec 2028");
  assert.deepEqual(coveredMonthsByYear(coverage), [
    { year: "2028", months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] },
  ]);
});

test("legacy coverage combines intersecting periods and known months while retaining gaps", () => {
  const coverage = poMonthCoverage(noPeriod, [
    billed("2027-01", period("2026-01-31", "2026-03-01")),
    billed("2026-02"), billed("2026-07"), billed("2026-07"),
  ]);
  assert.equal(coverage.count, 4);
  assert.equal(coverage.label, "Jan–Jul 2026");
  assert.equal(coverage.exportLabel, "Jan–Mar 2026, Jul 2026");
  assert.deepEqual(coveredMonthsByYear(coverage), [{ year: "2026", months: ["Jan", "Feb", "Mar", "Jul"] }]);
  assert.equal(poMonthCoverage(noPeriod, []).label, "");
});

test("a long PO computes its summary with a single span", () => {
  const coverage = poMonthCoverage(period("1000-01-01", "9999-12-31"), []);
  assert.equal(coverage.count, 108000);
  assert.equal(coverage.label, "Jan 1000–Dec 9999");
  assert.equal(coverage.spans.length, 1);
});

test("resource coverage counts overlapping POs once and keeps gaps and individual PO dates", () => {
  const first = poMonthCoverage(period("2026-11-27", "2027-01-07"), []);
  const second = poMonthCoverage(period("2027-01-03", "2027-02-17"), []);
  const last = poMonthCoverage(period("2027-05-01", "2027-05-31"), []);
  const combined = combinedPoCoverage([last, first, second, first]);
  assert.equal(combined.count, 5);
  assert.equal(combined.exportLabel, "Nov 2026–Feb 2027, May 2027");
  assert.deepEqual(coveredMonthsByYear(combined), [
    { year: "2026", months: ["Nov", "Dec"] },
    { year: "2027", months: ["Jan", "Feb", "May"] },
  ]);
  assert.deepEqual(first.spans, [{ start: "2026-11", end: "2027-01" }]);
});

test("the resource popup keeps each order's exact dates, even when contracts overlap or share a number", () => {
  const first = { id: "one", number: "PO-001", ...period("2026-01-07", "2026-02-13") };
  const second = { id: "two", number: "PO-002", ...period("2026-02-06", "2026-04-22") };
  const third = { ...first, id: "three" };
  const byOrder = poCoverageByOrder([second, first, third], [
    { orderId: "one", ...billed("2026-02", period("2026-02-01", "2026-02-28")) },
  ]);
  const coverage = combinedPoCoverage([byOrder.get("one"), byOrder.get("two"), byOrder.get("three"), byOrder.get("one")]);
  assert.equal(coverage.count, 4);
  assert.deepEqual(coverage.periods, [
    { orderId: "one", poNumber: "PO-001", start: "2026-01-07", end: "2026-02-13" },
    { orderId: "three", poNumber: "PO-001", start: "2026-01-07", end: "2026-02-13" },
    { orderId: "two", poNumber: "PO-002", start: "2026-02-06", end: "2026-04-22" },
  ]);
});

test("legacy entries keep distinct exact date pairs and monthly-only POs have unknown dates", () => {
  const order = { ...noPeriod, id: "legacy", number: "PO-003" };
  const first = billed("2028-02", period("2028-02-28", "2028-02-29"));
  const second = billed("2028-02", period("2028-02-01", "2028-02-09"));
  const coverage = poMonthCoverage(order, [first, second, first]);
  assert.equal(coverage.count, 1);
  assert.deepEqual(coverage.periods.map(({ start, end }) => [start, end]), [
    ["2028-02-01", "2028-02-09"], ["2028-02-28", "2028-02-29"],
  ]);
  const monthly = poMonthCoverage(order, [billed("2026-03"), billed("2026-05")]);
  assert.equal(monthly.label, "Mar, May 2026");
  assert.deepEqual(monthly.periods, [{ orderId: "legacy", poNumber: "PO-003", start: null, end: null }]);
});
