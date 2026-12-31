import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateSalesGoal,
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
