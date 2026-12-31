import { doc, serverTimestamp } from "firebase/firestore";
import { runTransaction } from "../firebase/firestoreAccess.js";
import { calculateSaleAmounts, calculateStockDeltas, updateStockAfterSale } from "../domain/sales.js";
import { getSaleTripEditFields } from "../domain/tripIdentity.js";
import { itemPersonFields, salePeopleFields, validateSalePeople } from "../domain/salePeople.js";
import { saleDateInput } from "../domain/saleTrip.js";
import { raffleCity, raffleTicketForSale } from "../domain/raffle.js";
import { getClientCityDisplay } from "../domain/clientCities.js";

const firebaseApi = { doc, serverTimestamp, runTransaction };

export function subtractPendingStock(products, entries, confirmedIds = new Set()) {
  const quantities = calculateStockDeltas([], entries
    .filter((entry) => !confirmedIds.has(entry.id))
    .flatMap((entry) => entry.sale.items));
  return products.map((product) => ({
    ...product,
    quantity: Math.max(0, Number(product.quantity || 0) - (quantities.get(product.id) || 0)),
  }));
}

export function prepareOfflineSale({ id, userId, form, client, products, now = new Date() }) {
  if (!id || !userId || !client || client.id !== form.clientId) {
    throw new Error("Selecione uma cliente já carregada neste aparelho.");
  }
  validateSalePeople(form);
  if (!saleDateInput(form.saleDate)) throw new Error("Informe uma data da compra válida.");
  if (!["avista", "prazo"].includes(form.paymentMethod)) throw new Error("Forma de pagamento inválida.");
  if (form.paymentMethod === "prazo" && !saleDateInput(form.dueDate)) {
    throw new Error("Informe o vencimento da compra a prazo.");
  }
  if (form.dueDate && (!saleDateInput(form.dueDate) || form.dueDate < form.saleDate)) {
    throw new Error("O vencimento não pode ser anterior à data da compra.");
  }
  if (!form.items.length || form.items.some((item) =>
    !item.productId || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) <= 0 ||
    !Number.isFinite(Number(item.price)) || Number(item.price) < 0
  )) throw new Error("Confira os produtos, quantidades e preços da venda.");

  const amountPaid = Number(form.amountPaid || 0);
  const amounts = calculateSaleAmounts(form.items, amountPaid);
  if (!Number.isFinite(amounts.total) || amounts.total <= 0 ||
      !Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > amounts.total) {
    throw new Error("Confira o total e o valor recebido da venda.");
  }
  if (form.paymentMethod === "avista" && amountPaid !== amounts.total) {
    throw new Error("Na venda à vista, o valor recebido deve ser igual ao total.");
  }
  const quantities = calculateStockDeltas([], form.items);
  for (const [productId, quantity] of quantities) {
    const product = products.find((item) => item.id === productId);
    if (!product) throw new Error("Selecione produtos já carregados neste aparelho.");
    if (quantity > Number(product.quantity || 0)) {
      throw new Error(`Estoque insuficiente para ${product.name}. Disponível neste aparelho: ${product.quantity}.`);
    }
  }
  const items = form.items.map((item) => {
    const product = products.find((record) => record.id === item.productId);
    return {
      productId: product.id,
      code: product.code || "",
      name: product.name || "",
      category: product.category || "",
      size: product.size || "",
      color: product.color || "",
      quantity: Number(item.quantity),
      unitPrice: Number(item.price),
      subtotal: Number(item.quantity) * Number(item.price),
      ...itemPersonFields(item, form),
    };
  });
  return {
    id, userId, createdAt: now.toISOString(), error: "",
    sale: {
      balanceModel: "per-sale",
      clientId: client.id,
      clientName: client.name || "",
      items,
      ...salePeopleFields(form),
      ...amounts,
      paymentMethod: form.paymentMethod,
      saleDate: new Date(`${form.saleDate}T12:00:00-03:00`).toISOString(),
      dueDate: form.dueDate ? new Date(`${form.dueDate}T12:00:00-03:00`).toISOString() : null,
      ...getSaleTripEditFields(form, true),
      tripCity: getClientCityDisplay(form.tripCity.trim() || client.city),
    },
  };
}

export async function commitOfflineSale({ db, entry, api = firebaseApi, raffleEnabled = false }) {
  const reference = (collection, id) => api.doc(db, "users", entry.userId, collection, id);
  const saleReference = reference("sales", entry.id);
  return api.runTransaction(db, async (transaction) => {
    const existing = await transaction.get(saleReference);
    if (existing.exists()) return { alreadyRecorded: true };

    const client = await transaction.get(reference("clients", entry.sale.clientId));
    if (!client.exists()) throw new Error("A cliente desta venda não existe mais no Firebase.");
    const city = raffleEnabled ? raffleCity(entry.sale.tripCity) : null;
    const campaignReference = city && reference("raffleCities", city.key);
    const campaignSnapshot = campaignReference ? await transaction.get(campaignReference) : null;
    const ticket = raffleTicketForSale(entry, campaignSnapshot?.exists() ? campaignSnapshot.data() : null);
    const quantities = calculateStockDeltas([], entry.sale.items);
    const updates = [];
    for (const [id, quantity] of quantities) {
      const productReference = reference("products", id);
      const snapshot = await transaction.get(productReference);
      if (!snapshot.exists()) throw new Error("Um produto desta venda não existe mais no Firebase.");
      const product = snapshot.data();
      if (quantity > Number(product.quantity || 0)) {
        throw new Error(`Conflito de estoque: ${product.name}. Disponível no Firebase: ${product.quantity || 0}; venda: ${quantity}.`);
      }
      updates.push([productReference, updateStockAfterSale(product.quantity, quantity)]);
    }
    for (const [productReference, quantity] of updates) {
      transaction.update(productReference, { quantity, updatedAt: api.serverTimestamp() });
    }
    if (ticket) {
      transaction.update(campaignReference, { nextNumber: ticket.raffleNumber + 1, lastSaleId: entry.id });
    }
    transaction.set(saleReference, {
      ...entry.sale,
      ...(ticket || {}),
      operationId: entry.id,
      saleDate: new Date(entry.sale.saleDate),
      dueDate: entry.sale.dueDate ? new Date(entry.sale.dueDate) : null,
      createdAt: new Date(entry.createdAt),
      updatedAt: api.serverTimestamp(),
    });
    if (entry.sale.amountPaid > 0) {
      transaction.set(api.doc(db, "users", entry.userId, "sales", entry.id, "payments", "initial"), {
        operationId: entry.id,
        saleId: entry.id,
        clientId: entry.sale.clientId,
        value: entry.sale.amountPaid,
        previousBalance: entry.sale.total,
        remainingBalance: entry.sale.pendingAmount,
        type: "initial",
        createdAt: new Date(entry.createdAt),
      });
    }
    return { alreadyRecorded: false };
  });
}

export async function synchronizeOfflineSales({ userId, store, commit, onChange = () => {}, isActive = () => true }) {
  const entries = await store.list(userId);
  for (const entry of entries) {
    if (!isActive()) break;
    try {
      await commit(entry);
    } catch (error) {
      console.error("Erro ao sincronizar venda:", error);
      await store.put({ ...entry, error: error.message || "Falha no envio ao Firebase. Tente novamente." });
      await onChange();
      continue;
    }
    // Remove only after server acknowledgement; a lost acknowledgement retries the same ID.
    await store.remove(userId, entry.id);
    await onChange();
  }
}

