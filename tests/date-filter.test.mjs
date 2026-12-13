import test from "node:test";
import assert from "node:assert/strict";
import {
  compareDates, dateBoundary, dateRange, initialDateFilter, matchesDate, matchesMonth, monthRange, todayDate,
} from "../src/domain/date-filter.ts";

test("calendar presets use the Singapore date and roll back across years", () => {
  const today = todayDate(new Date("2026-12-31T16:00:00Z"));
  assert.equal(today, "2027-01-01");
  const filter = initialDateFilter("2025");
  assert.deepEqual(dateRange({ ...filter, mode: "this-year" }, today), { start: "2027-01-01", end: "2027-12-31" });
  assert.deepEqual(dateRange({ ...filter, mode: "last-month" }, today), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(dateRange({ ...filter, mode: "year" }, today), { start: "2025-01-01", end: "2025-12-31" });
  assert.equal(monthRange("2024-02").end, "2024-02-29");
});

test("a custom range overlaps PO dates and includes its boundary billing months", () => {
  const filter = { ...initialDateFilter(), mode: "custom", start: "2026-12-22", end: "2027-01-03" };
  const range = dateRange(filter);
  assert.ok(matchesDate(range, "2026-09-01", "2026-12-22"));
  assert.ok(!matchesDate(range, "2026-09-01", "2026-12-21"));
  assert.ok(matchesMonth(filter, range, "2026-12"));
  assert.ok(matchesMonth(filter, range, "2027-01"));
  assert.ok(!matchesMonth(filter, range, "2027-02"));
  assert.equal(dateRange({ ...filter, end: "2026-12-21" }), null);
  assert.ok(!matchesMonth(filter, null, "2026-12"));
});

test("month selection respects its year and chronological order keeps empty dates last", () => {
  const filter = { ...initialDateFilter("2027"), mode: "month", months: ["01", "04"] };
  const range = dateRange(filter);
  assert.ok(matchesMonth(filter, range, "2027-01"));
  assert.ok(!matchesMonth(filter, range, "2027-02"));
  assert.ok(!matchesMonth(filter, range, "2026-04"));
  assert.deepEqual(dateRange({ ...filter, months: ["04"] }), { start: "2027-04-01", end: "2027-04-30" });
  const dates = ["2026-12", "", "2027-02", "2027-01"];
  assert.equal(dateBoundary(dates, "oldest"), "2026-12");
  assert.deepEqual(dates.sort((a, b) => compareDates(a, b, "newest")), ["2027-02", "2027-01", "2026-12", ""]);
});
