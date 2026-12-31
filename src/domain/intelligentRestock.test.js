import assert from "node:assert/strict";
import test from "node:test";

import { buildIntelligentRestock, buildPurchasePlanItems, calculatePurchaseProgress, validatePurchaseTotal, getInitialQuantity } from "./intelligentRestock.js";

test("calculates restock using only recorded initial, entries, returns and sales", () => {
  const rows = buildIntelligentRestock({
    products: [{ id: "p1", name: "Camisa", code: "C1", quantity: 2, initialQuantity: 10, size: "M" }],
    sales: [{ items: [{ productId: "p1", quantity: 6, size: "M" }] }],
    movements: [
      { productId: "p1", type: "entrada", quantity: 4 },
      { productId: "p1", type: "devolução", quantity: 2 },
    ],
  });
  assert.equal(rows[0].replenishmentQuantity, 4);
  assert.equal(rows[0].returnQuantity, 2);
  assert.equal(rows[0].soldQuantity, 6);
  assert.equal(rows[0].exitPercent, 37.5);
  assert.equal(rows[0].status, "Necessita reposição");
});

test("does not infer an initial quantity when the field is absent", () => {
  assert.deepEqual(getInitialQuantity({ quantity: 5 }), { known: false, quantity: null });
});

test("purchase plan uses ranked real stock and all supplied sales", () => {
  const products = [{id:"a", name:"Calça", size:"40", quantity:0, initialQuantity:20}, {id:"b", name:"Camisa", size:"M", quantity:2}, {id:"c", name:"Bermuda", quantity:30}];
  const sales = [{items:[{productId:"a", quantity:4},{productId:"b",quantity:1}]},{items:[{productId:"a",quantity:8},{productId:"b",quantity:5},{productId:"c",quantity:1}]}];
  const items = buildPurchasePlanItems({products,sales});
  assert.deepEqual(items.map(({productId,planned,soldQuantity,currentQuantity,initialQuantity}) => ({productId,planned,soldQuantity,currentQuantity,initialQuantity})), [{productId:"a",planned:12,soldQuantity:12,currentQuantity:0,initialQuantity:20},{productId:"b",planned:4,soldQuantity:6,currentQuantity:2,initialQuantity:null}]);
  assert.deepEqual(buildPurchasePlanItems({products,sales:[]}), []);
});


test('purchase progress never masks missing items with excess quantities', () => {
  const p = calculatePurchaseProgress([{productId:'a',planned:3},{productId:'b',planned:5}], [{productId:'a',quantity:5},{productId:'b',quantity:2}]);
  assert.equal(p.remaining,3); assert.equal(p.excess,2); assert.equal(p.purchased,7); assert.equal(p.percent,63);
});

test('purchase limit rejects excess or negative quantity and accepts exact remainder', () => {
  assert.equal(validatePurchaseTotal(8,3,5),8);
  assert.throws(()=>validatePurchaseTotal(8,3,6));
  assert.throws(()=>validatePurchaseTotal(8,3,-4));
});

test('missing opening stock uses documented trip history, not a made-up opening quantity',()=>{
 const items = buildPurchasePlanItems({products:[{id:'a',name:'Calça',quantity:1}],sales:[{tripName:'1ª',items:[{productId:'a',quantity:8}]},{tripName:'2ª',items:[{productId:'a',quantity:4}]}]});
 assert.equal(items[0].planned,5); assert.equal(items[0].targetQuantity,6); assert.equal(items[0].initialQuantity,null);
});
