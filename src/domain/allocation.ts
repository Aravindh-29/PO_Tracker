// Distribute integer units by largest remainder so allocations reconcile exactly.
function apportion(units: number, weights: number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (
    units === 0 || total <= 0 ||
    weights.some((weight) => !Number.isFinite(weight) || weight < 0)
  ) {
    return weights.map(() => 0);
  }
  const exact = weights.map((weight) => (Math.abs(units) * weight) / total);
  const result = exact.map(Math.floor);
  const remainder =
    Math.abs(units) - result.reduce((sum, share) => sum + share, 0);
  if (remainder > 0) {
    const priority = result
      .map((_, index) => index)
      .sort((a, b) => exact[b] - result[b] - (exact[a] - result[a]));
    for (let index = 0; index < remainder; index++) result[priority[index]]++;
  }
  return result.map((share) => (units < 0 && share > 0 ? -share : share));
}

export function normalizePercentages(weights: number[]) {
  return apportion(10000, weights).map((share) => share / 100);
}

export function allocateProfit(profit: number, percentages: number[]) {
  return apportion(Math.round(profit * 100), percentages).map(
    (share) => share / 100,
  );
}
