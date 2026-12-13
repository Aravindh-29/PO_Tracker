import assert from "node:assert/strict";
import test from "node:test";
import { poPeriodDays } from "../src/domain/po-period.ts";

test("PO periods count both dates, including across months and leap days", () => {
  assert.equal(poPeriodDays("2026-12-01", "2026-12-31"), 31);
  assert.equal(poPeriodDays("2026-12-31", "2027-01-02"), 3);
  assert.equal(poPeriodDays("2028-02-28", "2028-03-01"), 3);
  assert.equal(poPeriodDays("2026-12-01", "2026-12-01"), 1);
});

test("incomplete and reversed PO periods leave authorised days blank", () => {
  assert.equal(poPeriodDays("2026-12-01", ""), undefined);
  assert.equal(poPeriodDays("", "2026-12-01"), undefined);
  assert.equal(poPeriodDays("2026-12-31", "2026-12-01"), undefined);
});

