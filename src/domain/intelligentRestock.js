const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const text = (value) => String(value ?? "").trim();

const aliases = {
  initial: ["initialQuantity", "initialStock", "initialQty", "startingQuantity", "quantityInitial", "initial"],
  brand: ["brand", "marca", "brandName", "marcaNome"],
};

export function getInitialQuantity(product) {
  for (const field of aliases.initial) {
    if (product[field] !== undefined && product[field] !== null && product[field] !== "") {
      return { known: true, quantity: Math.max(0, number(product[field])) };
    }
  }
  return { known: false, quantity: null };
}

export function getProductBrand(product) {
  for (const field of aliases.brand) {
    const value = text(product[field]);
    if (value) return value;
  }
  return "";
}

export function getRecordDate(record) {
  const value = record?.saleDate || record?.createdAt || record?.date || record?.timestamp;
  if (!value) return null;
  if (typeof value?.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value?.seconds) {
    const date = new Date(value.seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const normalizedType = (type) => text(type).toLocaleLowerCase("pt-BR");

export function isEntryMovement(movement) {
  return ["entrada", "in", "purchase", "restock", "reposição", "reposicao"].includes(normalizedType(movement.type));
}

export function isReturnMovement(movement) {
  return ["devolucao", "devolução", "return", "retorno"].includes(normalizedType(movement.type));
}

export function isSaleMovement(movement) {
  return ["saida", "saída", "out", "sale", "venda", "baixa"].includes(normalizedType(movement.type));
}

export function getTripName(record) {
  return text(record.tripName || record.trip || record.viagem || record.tripLabel || record.tripId);
}

export function buildIntelligentRestock({ products = [], sales = [], movements = [] }) {
  const productById = new Map(products.map((product) => [product.id, product]));
  const soldByProduct = new Map();
  const soldByProductSize = new Map();

  for (const sale of sales) {
    for (const item of sale.items || []) {
      if (!item.productId || !productById.has(item.productId)) continue;
      const quantity = Math.max(0, number(item.quantity));
      if (!quantity) continue;
      soldByProduct.set(item.productId, (soldByProduct.get(item.productId) || 0) + quantity);
      const size = text(item.size || productById.get(item.productId)?.size);
      const key = `${item.productId}|${size}`;
      soldByProductSize.set(key, (soldByProductSize.get(key) || 0) + quantity);
    }
  }

  const entriesByProduct = new Map();
  const returnsByProduct = new Map();
  for (const movement of movements) {
    if (!movement.productId || !productById.has(movement.productId)) continue;
    const quantity = Math.max(0, number(movement.quantity));
    if (isEntryMovement(movement)) {
      entriesByProduct.set(movement.productId, (entriesByProduct.get(movement.productId) || 0) + quantity);
    }
    if (isReturnMovement(movement)) {
      returnsByProduct.set(movement.productId, (returnsByProduct.get(movement.productId) || 0) + quantity);
    }
  }

  return products.map((product) => {
    const initial = getInitialQuantity(product);
    const sold = soldByProduct.get(product.id) || 0;
    const entries = entriesByProduct.get(product.id) || 0;
    const returns = returnsByProduct.get(product.id) || 0;
    const availableForExit = initial.known ? initial.quantity + entries + returns : null;
    const exitPercent = availableForExit > 0 ? (sold / availableForExit) * 100 : null;
    const current = Math.max(0, number(product.quantity));
    let status = "Pouca saída";
    let priority = "Baixa";
    let suggested = 0;
    if (current === 0 && sold > 0) { status = "Reposição urgente"; priority = "Urgente"; suggested = Math.max(1, Math.ceil(sold * 0.5)); }
    else if (current <= 3 && sold > 0) { status = "Necessita reposição"; priority = "Alta"; suggested = Math.max(1, Math.ceil(sold * 0.5)); }
    else if (sold === 0 || (exitPercent !== null && exitPercent < 10)) { status = "Pouca saída"; priority = "Baixa"; suggested = 0; }
    else if (current > 3) { status = "Estoque suficiente"; priority = "Normal"; suggested = sold > 0 ? Math.max(0, Math.ceil(sold * 0.2) - current) : 0; suggested = Math.max(0, suggested); }
    const sizesSold = [...soldByProductSize.entries()]
      .filter(([key]) => key.startsWith(`${product.id}|`))
      .map(([key, quantity]) => ({ size: key.slice(key.indexOf("|") + 1) || "Não informado", quantity }));

    return {
      ...product,
      brand: getProductBrand(product),
      initialKnown: initial.known,
      initialQuantity: initial.quantity,
      replenishmentQuantity: entries,
      soldQuantity: sold,
      returnQuantity: returns,
      currentQuantity: current,
      exitPercent,
      status,
      priority,
      suggestedQuantity: suggested,
      size: text(product.size),
      sizesSold,
    };
  });
}


// Prepare a traceable purchase target without inventing an opening inventory.
export function buildPurchasePlanItems(input = {}) {
  const priorityOrder = { Urgente: 0, Alta: 1, Normal: 2, Baixa: 3 };
  const periods = new Set((input.sales || []).map((sale) => {
    const trip = getTripName(sale);
    const date = getRecordDate(sale);
    return trip || (date ? date.getFullYear() + '-T' + (Math.floor(date.getMonth() / 3) + 1) : '');
  }).filter(Boolean));
  return buildIntelligentRestock(input).map((row) => {
    const sold = Math.max(0, Math.floor(row.soldQuantity));
    const current = Math.max(0, Math.floor(row.currentQuantity));
    const opening = row.initialKnown && row.initialQuantity > 0 ? Math.floor(row.initialQuantity) : null;
    const configured = row.targetStock != null && row.targetStock !== '' && number(row.targetStock) > 0;
    let target = 0;
    let planned = 0;
    let basis = 'Sem histórico suficiente';
    if (opening !== null && sold > 0) {
      target = opening;
      planned = Math.min(sold, Math.max(0, target - current));
      basis = 'Estoque inicial registrado';
    } else if (configured) {
      target = Math.floor(number(row.targetStock));
      planned = Math.max(0, target - current);
      basis = 'Meta de estoque cadastrada';
    } else if (sold > 0) {
      target = Math.ceil(sold / Math.max(1, periods.size));
      planned = Math.max(0, target - current);
      basis = 'Média por viagem/período registrado';
    }
    const priority = planned === 0 ? 'Baixa' : current === 0 ? 'Urgente' : current <= 3 ? 'Alta' : 'Normal';
    return {
      productId: row.id, name: row.name || 'Produto sem nome', code: row.code || '',
      size: row.size || '', category: row.category || '', brand: row.brand || '',
      soldQuantity: sold, currentQuantity: current, initialQuantity: row.initialQuantity,
      targetQuantity: target, basis, priority, planned, suggested: planned,
      stockEntryConfirmed: false,
    };
  }).filter((row) => row.planned > 0)
    .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority] || b.soldQuantity - a.soldQuantity || a.name.localeCompare(b.name, 'pt-BR') || a.size.localeCompare(b.size, 'pt-BR'));
}

export function purchaseItemKey(item) { return String(item.productId) + '|' + String(item.size || ''); }

export function calculatePurchaseProgress(items = [], entries = []) {
  const boughtByKey = new Map();
  for (const entry of entries) {
    const key = purchaseItemKey(entry);
    boughtByKey.set(key, (boughtByKey.get(key) || 0) + Math.max(0, Math.floor(number(entry.quantity))));
  }
  let planned = 0, purchased = 0, remaining = 0, excess = 0;
  for (const item of items) {
    const goal = Math.max(0, Math.floor(number(item.planned)));
    const bought = boughtByKey.get(purchaseItemKey(item)) || 0;
    planned += goal;
    purchased += bought;
    remaining += Math.max(0, goal - bought);
    excess += Math.max(0, bought - goal);
  }
  return { boughtByKey, planned, purchased, remaining, excess, percent: planned ? Math.round((planned - remaining) / planned * 100) : 0,
    invested: entries.reduce((sum, entry) => sum + Math.max(0, number(entry.quantity)) * Math.max(0, number(entry.costPrice)), 0) };
}

export function validatePurchaseTotal(planned, purchased, change) {
  if (!Number.isInteger(change) || !Number.isInteger(purchased) || !Number.isInteger(planned)) throw new Error('Informe uma quantidade inteira.');
  const next = purchased + change;
  if (next < 0 || next > planned) throw new Error('Quantidade fora do limite da lista. Ajuste o planejado antes de comprar mais.');
  return next;
}

export function rankIntelligentRestock(rows) {
  const sizes = {};
  rows.forEach((row) => {
    (row.sizesSold || [{ size: row.size || "Não informado", quantity: row.soldQuantity }]).forEach(({ size, quantity }) => {
      sizes[size || "Não informado"] = (sizes[size || "Não informado"] || 0) + quantity;
    });
  });
  return {
    products: [...rows].sort((a, b) => b.soldQuantity - a.soldQuantity || a.name.localeCompare(b.name, "pt-BR")),
    sizes: Object.entries(sizes).map(([size, soldQuantity]) => ({ size, soldQuantity }))
      .sort((a, b) => b.soldQuantity - a.soldQuantity),
  };
}
