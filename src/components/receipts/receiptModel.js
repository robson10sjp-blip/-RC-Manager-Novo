import { formatRaffleNumber, RAFFLE_PRIZE } from "../../domain/raffle.js";
import { getRecordTripId, getTripOptionLabel } from "../../domain/tripIdentity.js";
import { buildPersonReceiptRows, saleItemLabel } from "../../domain/salePeople.js";

export function formatReceiptCurrency(value) {
  const number = Number(value || 0);

  return number.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatReceiptDate(value, includeTime = false) {
  if (!value) return "Não informada";

  let date;
  if (value?.toDate) {
    date = value.toDate();
  } else if (value?.seconds) {
    date = new Date(value.seconds * 1000);
  } else {
    date = new Date(value);
  }

  if (Number.isNaN(date.getTime())) return String(value);

  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(includeTime
      ? {
          hour: "2-digit",
          minute: "2-digit",
        }
      : {}),
  });
}

function getReceiptStatus(total, received, originalStatus) {
  if (originalStatus) {
    const normalizedStatus = String(originalStatus).toLowerCase();
    if (normalizedStatus === "pago" || normalizedStatus === "paid") return "PAGO";
    if (normalizedStatus === "parcial" || normalizedStatus === "partial") return "PARCIAL";
    if (normalizedStatus === "pendente" || normalizedStatus === "pending") return "PENDENTE";
  }

  if (received >= total && total > 0) return "PAGO";
  if (received > 0 && received < total) return "PARCIAL";
  return "PENDENTE";
}

function getReceiptPaymentMethod(method) {
  const methods = {
    cash: "Dinheiro",
    dinheiro: "Dinheiro",
    pix: "Pix",
    card: "Cartão",
    cartão: "Cartão",
    cartao: "Cartão",
    credit: "Cartão de crédito",
    debit: "Cartão de débito",
    prazo: "A prazo",
    "a prazo": "A prazo",
    vista: "À vista",
    "à vista": "À vista",
  };

  if (!method) return "A definir";
  return methods[String(method).toLowerCase()] || method;
}

export function buildReceiptModel({
  sale = {},
  tripOptions = [],
  receiptNumber,
} = {}) {
  const items = sale.items || sale.products || sale.saleItems || sale.produtos || [];
  const clientName =
    sale.clientName ||
    sale.customerName ||
    sale.clienteNome ||
    sale.client?.name ||
    sale.customer?.name ||
    sale.cliente?.nome ||
    "Cliente não informado";
  const dueDate =
    sale.dueDate ||
    sale.paymentDueDate ||
    sale.collectionDate ||
    sale.dataCobranca ||
    sale.dataVencimento;
  const paymentMethod =
    sale.paymentMethod ||
    sale.method ||
    sale.formaPagamento ||
    sale.paymentType;

  const calculatedTotal = items.reduce((sum, item) => {
    const quantity = Number(item.quantity || item.qty || item.quantidade || 1);
    const price = Number(
      item.price ??
        item.unitPrice ??
        item.salePrice ??
        item.preco ??
        item.valor ??
        0
    );
    return sum + quantity * price;
  }, 0);

  const total = Number(
    sale.total ||
      sale.totalValue ||
      sale.amount ||
      sale.valorTotal ||
      calculatedTotal
  );
  const received = Number(
    sale.amountPaid ||
      sale.received ||
      sale.paidAmount ||
      sale.valorRecebido ||
      0
  );
  const pending = Math.max(total - received, 0);
  const status = getReceiptStatus(total, received, sale.status || sale.situacao);

  const savedNumber =
    receiptNumber ||
    sale.receiptNumber ||
    sale.number ||
    sale.numeroRecibo ||
    sale.id;
  const number = String(savedNumber || "").replace(/[^a-z\d]/gi, "").slice(-6);
  const receiptCode = /^\d+$/.test(number)
    ? number.padStart(6, "0")
    : number.toUpperCase() || "Não informado";

  const rows = buildPersonReceiptRows(
    items.map((item, index) => {
      const quantity = Number(item.quantity || item.qty || item.quantidade || 1);
      const unitPrice = Number(
        item.price ??
          item.unitPrice ??
          item.salePrice ??
          item.preco ??
          item.valor ??
          0
      );
      const subtotal = Number(
        item.subtotal ?? item.total ?? item.valorTotal ?? quantity * unitPrice
      );
      const name =
        item.name ||
        item.productName ||
        item.description ||
        item.nome ||
        item.produto ||
        "Produto";

      return {
        key: `${item.id || name}-${index}`,
        quantity,
        unitPrice,
        subtotal,
        name: saleItemLabel({ ...item, name }),
        personId: item.personId,
      };
    }),
    sale
  );

  const tripLabel = [
    getRecordTripId(sale) ? getTripOptionLabel(sale, tripOptions) : "",
    sale.tripCity,
  ].filter(Boolean).join(" • ");

  return {
    clientName,
    raffleNumber: formatRaffleNumber(sale.raffleNumber),
    raffleCity: sale.raffleCity || "",
    rafflePrize: RAFFLE_PRIZE,
    dueDateText: dueDate ? formatReceiptDate(dueDate) : "Não informada",
    paymentMethodText: getReceiptPaymentMethod(paymentMethod),
    tripLabel,
    status,
    receiptCode,
    rows,
    total,
    received,
    pending,
  };
}

