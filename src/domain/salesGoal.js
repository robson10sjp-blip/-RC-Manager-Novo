import { getSaleTrip } from "./saleTrip.js";

export function currentGoalPeriod(now = new Date()) {
  const { tripYear, tripNumber } = getSaleTrip({ saleDate: now });
  return { year: tripYear, trip: tripNumber };
}

export function goalPeriodPreferenceKey(uid, current) {
  return `rc:sales-goal-period:${uid}:${getSalesGoalKey(current.year, current.trip)}`;
}

export function restoreGoalPeriod(raw, fallback) {
  try {
    const period = JSON.parse(raw);
    if (Number.isInteger(period?.year) && period.year >= 2000 && period.year <= 2100 && [1, 2, 3, 4].includes(period.trip)) return period;
  } catch { /* No saved view. */ }
  return fallback;
}

export function parseSalesGoal(value) {
  const normalized = String(value ?? "").trim().replace(/\s/g, "");
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(normalized)) return null;
  const amount = Number(normalized.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(amount) && amount > 0 && amount <= 1e12 ? amount : null;
}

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
