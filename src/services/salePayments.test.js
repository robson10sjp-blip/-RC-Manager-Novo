import assert from "node:assert/strict";
import test from "node:test";
import { recordSalePayment } from "./salePayments.js";

function createFakeApi(initialRecords) {
  const records = new Map(Object.entries(initialRecords));
  const transactionWrites = [];
  const db = {};

  const api = {
    records,
    transactionWrites,
    db,
    collection: (_db, ...path) => ({ path: path.join("/") }),
    doc: (target, ...path) => ({
      path: target?.path ? `${target.path}/${path[0]}` : path.join("/"),
    }),
    serverTimestamp: () => "server-time",
    runTransaction: async (_db, callback) => {
      const writes = [];
      const result = await callback({
        get: async (reference) => {
          const value = records.get(reference.path);
          return {
            exists: () => value !== undefined,
            data: () => value,
          };
        },
        update: (reference, value) => writes.push({ type: "update", reference, value }),
        set: (reference, value) => writes.push({ type: "set", reference, value }),
      });

      for (const write of writes) {
        const previous = records.get(write.reference.path);
        records.set(
          write.reference.path,
          write.type === "update" ? { ...previous, ...write.value } : write.value
        );
        transactionWrites.push(write);
      }

      return result;
    },
  };

  return api;
}

test("receives an old purchase in full without changing aggregate or other purchase balances", async () => {
  const api = createFakeApi({
    "users/user-1/sales/old-purchase": {
      clientId: "client-1",
      total: 450,
      amountPaid: 250,
      pendingAmount: 200,
      status: "partial",
    },
    "users/user-1/sales/other-purchase": {
      clientId: "client-1",
      total: 300,
      amountPaid: 100,
      pendingAmount: 200,
      status: "partial",
    },
    "users/user-1/clients/client-1": {
      totalDebt: 75,
      totalReceived: 900,
    },
  });
  const args = {
    db: api.db,
    userId: "user-1",
    saleId: "old-purchase",
    amount: 200,
    operationId: "payment-1",
    api,
  };

  assert.deepEqual(await recordSalePayment(args), {
    alreadyRecorded: false,
    updatedBalance: { amountPaid: 450, pendingAmount: 0, status: "paid" },
  });

  assert.deepEqual(api.records.get("users/user-1/sales/old-purchase"), {
    clientId: "client-1",
    total: 450,
    amountPaid: 450,
    pendingAmount: 0,
    status: "paid",
    updatedAt: "server-time",
  });
  assert.deepEqual(api.records.get("users/user-1/sales/other-purchase"), {
    clientId: "client-1",
    total: 300,
    amountPaid: 100,
    pendingAmount: 200,
    status: "partial",
  });
  assert.deepEqual(api.records.get("users/user-1/clients/client-1"), {
    totalDebt: 75,
    totalReceived: 900,
  });
  assert.deepEqual(api.records.get("users/user-1/sales/old-purchase/payments/payment-1"), {
    operationId: "payment-1",
    saleId: "old-purchase",
    clientId: "client-1",
    value: 200,
    previousBalance: 200,
    remainingBalance: 0,
    createdAt: "server-time",
  });
  assert.equal(api.transactionWrites.filter((write) => write.type === "set").length, 1);
  assert.deepEqual(await recordSalePayment(args), { alreadyRecorded: true });
  assert.equal(api.transactionWrites.filter((write) => write.type === "set").length, 1);
});

test("a partial payment leaves the selected old purchase partially open", async () => {
  const api = createFakeApi({
    "users/user-1/sales/old-purchase": {
      clientId: "client-1",
      total: 450,
      amountPaid: 250,
      pendingAmount: 200,
      status: "partial",
    },
    "users/user-1/sales/other-purchase": {
      clientId: "client-1",
      total: 300,
      amountPaid: 100,
      pendingAmount: 200,
      status: "partial",
    },
    "users/user-1/clients/client-1": { totalDebt: 75 },
  });

  await recordSalePayment({
    db: api.db,
    userId: "user-1",
    saleId: "old-purchase",
    amount: 50,
    operationId: "payment-partial",
    api,
  });

  assert.deepEqual(
    (({ amountPaid, pendingAmount, status }) => ({ amountPaid, pendingAmount, status }))(
      api.records.get("users/user-1/sales/old-purchase")
    ),
    { amountPaid: 300, pendingAmount: 150, status: "partial" }
  );
  assert.equal(
    api.records.get("users/user-1/sales/other-purchase").pendingAmount,
    200
  );
});
