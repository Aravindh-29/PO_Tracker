import test from "node:test";
import assert from "node:assert/strict";
import { billingRemarkSuggestion, estimateUnbilledDays, metrics } from "../src/domain/finance.ts";

const sample = {
  rate: 100,
  workedDays: 20,
  billedDays: 10,
  costPerDay: 50,
  taxRate: 30,
  expenses: 350,
  bonus: 500,
  bgv: 200,
};

test("partial billing incurs every worked day's cost and reports the gap separately", () => {
  assert.deepEqual(metrics(sample), {
    revenue: 1000,
    cost: 1000,
    tax: 300,
    extras: 1050,
    gap: 10,
    unbilled: 1000,
    profit: -1350,
  });
});

test("a fully billed second month reconciles to the same PO", () => {
  const july = metrics({
    ...sample,
    billedDays: 20,
    expenses: 0,
    bonus: 0,
    bgv: 0,
  });
  assert.equal(july.profit, 400);
  assert.equal(july.profit + metrics(sample).profit, -950);
  assert.equal(july.unbilled, 0);
});

test("manually recorded unbilled days control the gap without changing revenue or cost", () => {
  const result = metrics({ ...sample, unbilledDays: 4 });
  assert.equal(result.gap, 4);
  assert.equal(result.unbilled, 400);
  assert.equal(result.revenue, 1000);
  assert.equal(result.cost, 1000);
  assert.equal(metrics({ ...sample, unbilledDays: 0 }).unbilled, 0);
});

test("the unbilled estimate uses worked and billed days", () => {
  assert.equal(estimateUnbilledDays("30", "10"), 20);
  assert.equal(estimateUnbilledDays("10", "20"), 0);
  assert.equal(estimateUnbilledDays("20.75", "20.2"), 0.55);
  assert.equal(estimateUnbilledDays("20", "0"), 20);
  assert.equal(estimateUnbilledDays("", "20"), undefined);
  assert.equal(estimateUnbilledDays("20", ""), undefined);
});

test("remark suggestions distinguish unbilled work from unused authorised days", () => {
  assert.equal(billingRemarkSuggestion(20, 20, 20, 0), "All worked days are billable.");
  assert.equal(billingRemarkSuggestion(20, 30, 20, 10), "10 unbilled days. Add the status of the additional PO.");
  assert.equal(billingRemarkSuggestion(20, 10, 10, 0), "10 authorised days unused.");
  assert.equal(billingRemarkSuggestion(20, 20, 10, 10), "10 unbilled days. Add the reason for the billing gap.");
  assert.equal(billingRemarkSuggestion(20, 30, 30, 0), "Billed days exceed the recorded PO allowance.");
});

test("fractional days use currency precision and entry-specific cost and tax", () => {
  const result = metrics({
    ...sample,
    rate: 123.45,
    billedDays: 0.75,
    workedDays: 1.25,
    costPerDay: 56.78,
    taxRate: 8.25,
    expenses: 0,
    bonus: 0,
    bgv: 0,
  });
  assert.deepEqual(result, {
    revenue: 92.59,
    cost: 70.98,
    tax: 7.64,
    extras: 0,
    gap: 0.5,
    unbilled: 61.73,
    profit: 13.97,
  });
});
