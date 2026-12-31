import {
  collection,
  doc,
  serverTimestamp,
} from "firebase/firestore";
import { runTransaction } from "../firebase/firestoreAccess.js";
import { applyPaymentToSale } from "../domain/sales.js";

const firebaseApi = { collection, doc, serverTimestamp, runTransaction };

export async function recordSalePayment({
  db,
  userId,
  saleId,
  amount,
  operationId,
  api = firebaseApi,
}) {
  if (!userId || !saleId || !operationId) {
    throw new Error("Não foi possível identificar a compra ou o recebimento.");
  }

  const paymentAmount = Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
  const saleReference = api.doc(db, "users", userId, "sales", saleId);
  const paymentsReference = api.collection(
    db,
    "users",
    userId,
    "sales",
    saleId,
    "payments"
  );
  const paymentReference = api.doc(paymentsReference, operationId);

  return api.runTransaction(db, async (transaction) => {
    const paymentSnapshot = await transaction.get(paymentReference);
    if (paymentSnapshot.exists()) return { alreadyRecorded: true };

    const saleSnapshot = await transaction.get(saleReference);
    if (!saleSnapshot.exists()) throw new Error("Venda não encontrada.");

    const savedSale = saleSnapshot.data();
    const savedPending = Number(savedSale.pendingAmount || 0);
    const updatedBalance = applyPaymentToSale(
      {
        total: savedSale.total,
        amountPaid: savedSale.amountPaid,
        pendingAmount: savedPending,
      },
      paymentAmount
    );

    transaction.update(saleReference, {
      ...updatedBalance,
      updatedAt: api.serverTimestamp(),
    });
    transaction.set(paymentReference, {
      operationId,
      saleId,
      clientId: savedSale.clientId || "",
      value: paymentAmount,
      previousBalance: savedPending,
      remainingBalance: updatedBalance.pendingAmount,
      createdAt: api.serverTimestamp(),
    });

    return { alreadyRecorded: false, updatedBalance };
  });
}
