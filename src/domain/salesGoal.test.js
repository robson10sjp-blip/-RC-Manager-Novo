import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateSalesGoal,
  currentGoalPeriod,
  goalPeriodPreferenceKey,
  restoreGoalPeriod,
  parseSalesGoal,
  mergeConfirmedAndPendingSales,
} from "./salesGoal.js";

test("calcula meta de vendas sem somar recebimentos", () => {
  const result = calculateSalesGoal({
    goal: 130000,
    sales: [
      { total: 77235, amountPaid: 60000 },
      { total: 15000, amountPaid: 15000 },
    ],
  });

  assert.equal(result.sold, 92235);
  assert.equal(result.remaining, 37765);
  assert.equal(result.percentage, 92235 / 130000 * 100);
  assert.equal(result.achieved, false);
});

test("mostra excedente somente após atingir a meta", () => {
  const result = calculateSalesGoal({
    goal: 130000,
    sales: [{ total: 140000 }],
  });

  assert.equal(result.achieved, true);
  assert.equal(result.remaining, 0);
  assert.equal(result.exceeded, 10000);
});

test("não conta duas vezes venda confirmada que ainda aparece na fila offline", () => {
  const merged = mergeConfirmedAndPendingSales(
    [{ id: "sale-1", total: 77235 }],
    [
      { id: "sale-1", sale: { total: 77235 } },
      { id: "sale-2", sale: { total: 10000 } },
    ]
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[1].offlinePending, true);
  assert.equal(calculateSalesGoal({ goal: 130000, sales: merged }).sold, 87235);
});

test("seleciona automaticamente cada viagem conforme calendário comercial", () => {
  assert.deepEqual(currentGoalPeriod(new Date("2026-12-31T23:59:00-03:00")), { year: 2026, trip: 4 });
  assert.deepEqual(currentGoalPeriod(new Date("2027-01-01T00:00:00-03:00")), { year: 2027, trip: 1 });
  assert.deepEqual(currentGoalPeriod(new Date("2027-04-01T00:00:00-03:00")), { year: 2027, trip: 2 });
  assert.notEqual(goalPeriodPreferenceKey("a", { year: 2026, trip: 4 }), goalPeriodPreferenceKey("a", { year: 2027, trip: 1 }));
  assert.notEqual(goalPeriodPreferenceKey("a", { year: 2027, trip: 1 }), goalPeriodPreferenceKey("b", { year: 2027, trip: 1 }));
  assert.deepEqual(restoreGoalPeriod('{"year":2027,"trip":1}', {year:2026,trip:4}), {year:2027,trip:1});
  assert.deepEqual(restoreGoalPeriod('{"year":2027,"trip":5}', {year:2026,trip:4}), {year:2026,trip:4});
});

test("interpreta valores em reais e rejeita metas vazias, inválidas ou negativas", () => {
  assert.equal(parseSalesGoal("150.000,00"), 150000);
  assert.equal(parseSalesGoal("180000"), 180000);
  assert.equal(parseSalesGoal("150.000,75"), 150000.75);
  for (const input of ["", "-100", "0", "1..000", "100,999", "abc"]) assert.equal(parseSalesGoal(input), null);
});

test("meta permanece constante mesmo quando as vendas ultrapassam cem por cento", () => {
  const result = calculateSalesGoal({ goal: 150000, sales: [{total: 175000}] });
  assert.equal(result.target, 150000);
  assert.equal(result.exceeded, 25000);
  assert.ok(result.percentage > 100);
});
