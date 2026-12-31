import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { createOfflineSaleStore } from "./offlineSaleStore.js";
import { commitOfflineSale, prepareOfflineSale, subtractPendingStock, synchronizeOfflineSales } from "./offlineSales.js";
import { getClientCityDisplay } from "../domain/clientCities.js";

const client = { id: "client-1", name: "Cliente Ficticia", city: "Cidade Teste" };
const products = [{ id: "product-1", name: "Blusa Teste", quantity: 5, salePrice: 20 }];
function prepare(overrides = {}) {
  return prepareOfflineSale({
    id: "sale-1", userId: "user-1", client, products, now: new Date("2026-11-14T19:00:00Z"),
    form: {
      clientId: client.id, saleDate: "2026-09-30", dueDate: "2026-12-30",
      paymentMethod: "prazo", amountPaid: 10, tripCity: "Cidade Original",
      items: [{ productId: "product-1", quantity: 2, price: 20 }],
      ...overrides,
    },
  });
}

function fakeServer() {
  const records = new Map([
    ["users/user-1/clients/client-1", client],
    ["users/user-1/products/product-1", { ...products[0] }],
  ]);
  const api = {
    doc: (_db, ...segments) => segments.join("/"),
    serverTimestamp: () => "server-time",
    runTransaction: async (_db, action) => {
      const writes = [];
      const result = await action({
        get: async (path) => ({ exists: () => records.has(path), data: () => records.get(path) }),
        update: (path, data) => writes.push([path, { ...records.get(path), ...data }]),
        set: (path, data) => writes.push([path, data]),
      });
      for (const [path, data] of writes) records.set(path, data);
      return result;
    },
  };
  return { records, api };
}

test("offline sale survives a reopened store and syncs stock/payment once after lost acknowledgement", async () => {
  const indexedDB = new IDBFactory();
  const firstStore = createOfflineSaleStore(indexedDB);
  const entry = prepare();
  await firstStore.put(entry);
  const reopened = createOfflineSaleStore(indexedDB);
  assert.deepEqual((await reopened.list("user-1"))[0].sale, entry.sale);
  assert.deepEqual(await reopened.list("other-user"), []);
  assert.equal(subtractPendingStock(products, await reopened.list("user-1"))[0].quantity, 3);
  const server = fakeServer();
  let loseAcknowledgement = true;
  const commit = async (saved) => {
    await commitOfflineSale({ entry: saved, api: server.api });
    if (loseAcknowledgement) {
      loseAcknowledgement = false;
      throw new Error("Conexão interrompida após o envio.");
    }
  };
  await synchronizeOfflineSales({ userId: "user-1", store: reopened, commit });
  assert.match((await reopened.list("user-1"))[0].error, /Conexão interrompida/);
  assert.equal(subtractPendingStock([{ ...products[0], quantity: 3 }], [entry], new Set([entry.id]))[0].quantity, 3);
  await synchronizeOfflineSales({ userId: "user-1", store: reopened, commit });
  assert.equal((await reopened.list("user-1")).length, 0);
  assert.equal(server.records.get("users/user-1/products/product-1").quantity, 3);
  const sale = server.records.get("users/user-1/sales/sale-1");
  assert.equal(sale.saleDate.toISOString(), "2026-09-30T15:00:00.000Z");
  assert.equal(sale.createdAt.toISOString(), entry.createdAt);
  assert.equal(sale.clientId, client.id);
  assert.equal(sale.tripCity, "Cidade Original");
  assert.equal(sale.pendingAmount, 30);
  assert.equal(server.records.get("users/user-1/sales/sale-1/payments/initial").value, 10);
  assert.equal([...server.records.keys()].filter((key) => key.includes("/payments/")).length, 1);
});

test("stock conflict keeps queue intact without a sale, payment or partial stock change; retry succeeds", async () => {
  const store = createOfflineSaleStore(new IDBFactory());
  const entry = prepare();
  await store.put(entry);
  const server = fakeServer();
  server.records.get("users/user-1/products/product-1").quantity = 1;
  const commit = (saved) => commitOfflineSale({ entry: saved, api: server.api });
  await synchronizeOfflineSales({ userId: entry.userId, store, commit });
  assert.match((await store.list(entry.userId))[0].error, /Conflito de estoque/);
  assert.equal(server.records.has("users/user-1/sales/sale-1"), false);
  assert.equal(server.records.has("users/user-1/sales/sale-1/payments/initial"), false);
  assert.equal(server.records.get("users/user-1/products/product-1").quantity, 1);
  server.records.get("users/user-1/products/product-1").quantity = 5;
  await synchronizeOfflineSales({ userId: entry.userId, store, commit });
  assert.equal((await store.list(entry.userId)).length, 0);
  assert.equal(server.records.get("users/user-1/products/product-1").quantity, 3);
});

test("cash sale aggregates repeated products/persons and rejects overselling local reservations", async () => {
  const entry = prepare({
    paymentMethod: "avista", amountPaid: 60,
    people: [{ id: "p1", name: "Pessoa Um" }, { id: "p2", name: "Pessoa Dois" }],
    items: [
      { productId: "product-1", quantity: 1, price: 20, personId: "p1" },
      { productId: "product-1", quantity: 2, price: 20, personId: "p2" },
    ],
  });
  const server = fakeServer();
  await commitOfflineSale({ entry, api: server.api });
  assert.equal(server.records.get("users/user-1/products/product-1").quantity, 2);
  assert.equal(server.records.get("users/user-1/sales/sale-1/payments/initial").value, 60);
  assert.equal(server.records.get("users/user-1/sales/sale-1").pendingAmount, 0);
  assert.equal(server.records.get("users/user-1/sales/sale-1").items[1].personId, "p2");
  const reserved = subtractPendingStock(products, [entry]);
  assert.throws(() => prepareOfflineSale({
    id: "sale-2", userId: "user-1", client, products: reserved,
    form: { clientId: client.id, saleDate: "2026-11-14", dueDate: "", tripCity: "", paymentMethod: "avista", amountPaid: 60,
      items: [{ productId: "product-1", quantity: 3, price: 20 }] },
  }), /Estoque insuficiente/);
});

test("a failed local write rejects instead of confirming that the sale was saved", async () => {
  await assert.rejects(createOfflineSaleStore(undefined).put(prepare()), /não permite salvar/);
});

test("offline sale canonicalizes Rio Maria legacy spelling for its city and filters", () => {
  const legacyClient = { ...client, city: "  RIO MARIA – PA " };
  const entry = prepareOfflineSale({
    id: "rio-sale", userId: "user-1", client: legacyClient, products,
    form: {
      clientId: client.id,
      saleDate: "2026-11-20",
      dueDate: "2027-02-20",
      paymentMethod: "prazo",
      amountPaid: 0,
      tripCity: " Rio Maria ",
      items: [{ productId: "product-1", quantity: 1, price: 20 }],
    },
  });
  assert.equal(entry.sale.tripCity, "Rio Maria – PA");
  assert.equal(entry.sale.tripCity, getClientCityDisplay(legacyClient.city));
});


test("sorteio: venda nova emite uma vez, retry é idempotente e edição não altera número", async () => {
  const server = fakeServer();
  const path = "users/user-1/raffleCities/rio-maria";
  server.records.set(path, { status: "open", startedAt: "2026-11-01T00:00:00Z", nextNumber: 1, lastSaleId: "" });
  const entry = prepare({ tripCity: "Rio Maria" });
  await commitOfflineSale({ entry, api: server.api, raffleEnabled: true });
  await commitOfflineSale({ entry, api: server.api, raffleEnabled: true });
  const saved = server.records.get("users/user-1/sales/sale-1");
  assert.equal(saved.raffleNumber, 1);
  assert.equal(saved.raffleCityKey, "rio-maria");
  assert.equal(server.records.get(path).nextNumber, 2);
  const second = {...entry,id:"sale-2"};
  await commitOfflineSale({entry:second,api:server.api,raffleEnabled:true});
  assert.equal(server.records.get("users/user-1/sales/sale-2").raffleNumber,2);
  assert.equal(server.records.get(path).nextNumber,3);
});

test("sorteio: venda antes da ativação e feature desativada preservam venda normal", async () => {
  const server = fakeServer();
  const path = "users/user-1/raffleCities/rio-maria";
  server.records.set(path, {status:"open",startedAt:"2026-12-01T00:00:00Z",nextNumber:1,lastSaleId:""});
  const entry = prepare({tripCity:"Rio Maria"});
  await commitOfflineSale({entry,api:server.api,raffleEnabled:true});
  assert.equal(server.records.get("users/user-1/sales/sale-1").raffleNumber,undefined);
  assert.equal(server.records.get(path).nextNumber,1);
});
