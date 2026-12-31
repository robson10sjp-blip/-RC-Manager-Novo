export function getSalesGoalKey(tripYear, tripNumber) {
  return `trip-${Number(tripYear)}-${Number(tripNumber)}`;
}

export function calculateSalesGoal({ goal = 0, sales = [] }) {
  const target = Math.max(0, Number(goal || 0));
  const sold = sales.reduce((sum, sale) => sum + Math.max(0, Number(sale?.total || 0)), 0);
  const remaining = Math.max(0, target - sold);
  const exceeded = Math.max(0, sold - target);
  const percentage = target > 0 ? (sold / target) * 100 : 0;

  return {
    target,
    sold,
    remaining,
    exceeded,
    percentage,
    achieved: target > 0 && sold >= target,
  };
}

export function mergeConfirmedAndPendingSales(confirmedSales = [], pendingEntries = []) {
  const confirmedIds = new Set(confirmedSales.map((sale) => sale.id).filter(Boolean));
  const pendingOnly = pendingEntries
    .filter((entry) => !confirmedIds.has(entry.id))
    .map((entry) => ({ ...entry.sale, id: entry.id, offlinePending: true }));

  return [...confirmedSales, ...pendingOnly];
}
