import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import jsPDF from "jspdf";
import { auth, db } from "../firebase/config";
import { addDoc, runTransaction } from "../firebase/firestoreAccess";
import { isFirestoreReadOnly } from "../firebase/writePolicy";
import { buildPurchasePlanItems, calculatePurchaseProgress, validatePurchaseTotal, getInitialQuantity } from "../domain/intelligentRestock";
import "./PurchaseRestock.css";

const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const EMPTY_ITEMS = [];
const itemKey = (item) => `${item.productId}|${item.size || ""}`;
const cleanId = (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, "-");

export default function PurchaseRestock({ products = [], sales = [], movements = [], dataReady = false, dataError = "", isActive = false }) {
  const [uid, setUid] = useState("");
  const [plans, setPlans] = useState([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [plansReady, setPlansReady] = useState(false);
  const [plansServerReady, setPlansServerReady] = useState(false);
  const [entriesReady, setEntriesReady] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [creatingPlan, setCreatingPlan] = useState(false);
  const activePlan = plans.find((plan) => plan.id === selectedPlanId) || plans.find((plan) => plan.status !== "finalizado") || plans[0] || null;
  const [entries, setEntries] = useState([]);
  const items = activePlan?.items || EMPTY_ITEMS;
  const [entriesPlanId, setEntriesPlanId] = useState("");
  const planEntries = entriesPlanId === activePlan?.id ? entries : EMPTY_ITEMS;
  const [pendingOnly, setPendingOnly] = useState(true);
  const [drafts, setDrafts] = useState({});
  const [editingEntry, setEditingEntry] = useState(null);
  const [editDraft, setEditDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [manualId, setManualId] = useState("");
  const [manualQuantity, setManualQuantity] = useState(1);
  const [feedback, setFeedback] = useState("");
  const actionLock = useRef(false);
  const autoAttempt = useRef("");
  const creating = useRef(false);
  const readOnly = isFirestoreReadOnly();

  useEffect(() => onAuthStateChanged(auth, user => {
    setUid(user?.uid || ""); setPlans([]); setSelectedPlanId(""); setPlansReady(false); setPlansServerReady(false); setSyncError(""); setEntries([]); setEntriesReady(false); setEntriesPlanId(""); autoAttempt.current = "";
  }), []);

  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(collection(db, "users", uid, "purchasePlans"), { includeMetadataChanges: true }, (snapshot) => {
      setPlans(snapshot.docs.map((document) => ({ id: document.id, ...document.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
      setPlansReady(true);
      setPlansServerReady(!snapshot.metadata.fromCache);
    }, (error) => setSyncError("Falha ao carregar listas: " + error.message));
  }, [uid]);

  const generatedItems = useMemo(() => dataReady && !dataError ? buildPurchasePlanItems({ products, sales, movements }) : [], [products, sales, movements, dataReady, dataError]);

  const activeId = activePlan?.id || "";
  useEffect(() => {
    if (!uid || !activeId) return undefined;
    return onSnapshot(collection(db, "users", uid, "purchaseEntries"), { includeMetadataChanges: true }, (snapshot) => {
      setEntries(snapshot.docs.map((document) => ({ id: document.id, ...document.data() }))
        .filter((entry) => entry.planId === activeId));
      setEntriesPlanId(activeId);
      setEntriesReady(!snapshot.metadata.fromCache);
    }, (error) => setSyncError("Falha ao carregar compras: " + error.message));
  }, [uid, activeId]);

  const totals = useMemo(() => calculatePurchaseProgress(items, planEntries), [items, planEntries]);
  const purchasedByKey = totals.boughtByKey;
  const closed = activePlan?.status === "finalizado";
  const canEdit = !readOnly && entriesReady && !syncError && entriesPlanId === activePlan?.id && !closed && !busy;
  const categories = useMemo(() => [...new Set(items.map(item => item.category || products.find(p => p.id === item.productId)?.category || "").filter(Boolean))].sort((a,b) => a.localeCompare(b,"pt-BR")), [items,products]);

  async function withAction(callback) {
    if (actionLock.current || readOnly) return;
    actionLock.current = true;
    setBusy(true);
    setFeedback("");
    try { await callback(); }
    catch (error) { alert(error.message || String(error)); }
    finally { actionLock.current = false; setBusy(false); }
  }

  const planReference = useCallback(() => doc(db, "users", uid, "purchasePlans", activeId), [uid,activeId]);

  function savedItem(plan, item, allowClosed = false) {
    if (!allowClosed && plan.status === "finalizado") throw new Error("Esta lista está finalizada.");
    const current = (plan.items || []).find(candidate => itemKey(candidate) === itemKey(item));
    if (!current) throw new Error("Mercadoria não encontrada na lista.");
    if (current.stockEntryConfirmed) throw new Error("A entrada já foi confirmada. Não é possível alterar as compras deste item.");
    return current;
  }

  function savedBought(current, item) {
    return Number.isInteger(current.purchasedQuantity) ? current.purchasedQuantity : purchasedByKey.get(itemKey(item)) || 0;
  }

  function replaceItem(plan, item, patch) {
    return (plan.items || []).map(candidate => itemKey(candidate) === itemKey(item) ? { ...candidate, ...patch } : candidate);
  }

  async function updatePlanned(item, value) {
    const quantity = Number(value);
    if (!canEdit || !activePlan || String(value).trim() === "" || !Number.isInteger(quantity) || quantity < 0) return;
    if (quantity === number(item.planned)) return;
    await withAction(async () => {
      const ref = planReference();
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(ref);
        const plan = snapshot.data();
        const current = savedItem(plan, item);
        const bought = savedBought(current, item);
        if (quantity < bought) throw new Error("O planejado não pode ficar abaixo do que já foi comprado.");
        transaction.update(ref, { items: replaceItem(plan, item, { planned: quantity, purchasedQuantity: bought }), updatedAt: serverTimestamp() });
      });
      setFeedback("Quantidade planejada atualizada.");
    });
  }

  function getDraft(key) {
    return drafts[key] || { quantity: 1, supplier: "", costPrice: "" };
  }

  function setDraft(key, patch) {
    setDrafts((current) => ({ ...current, [key]: { ...(current[key] || { quantity: 1, supplier: "", costPrice: "" }), ...patch } }));
  }

  async function addEntry(item, overrideDraft) {
    if (!uid || !activePlan || !canEdit || item.stockEntryConfirmed) return;
    const key = itemKey(item);
    const draft = overrideDraft || getDraft(key);
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) return alert("Informe uma quantidade inteira maior que zero.");
    await withAction(async () => {
      const ref = planReference();
      const entryRef = doc(collection(db, "users", uid, "purchaseEntries"));
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(ref);
        const plan = snapshot.data();
        const current = savedItem(plan, item);
        const bought = savedBought(current, item);
        const next = validatePurchaseTotal(Number(current.planned), bought, quantity);
        transaction.set(entryRef, { planId: activePlan.id, productId: item.productId, name: item.name, code: item.code || "", size: item.size || "", quantity, supplier: String(draft.supplier || "").trim(), costPrice: Math.max(0, number(draft.costPrice)), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        transaction.update(ref, { items: replaceItem(plan, item, { purchasedQuantity: next }), updatedAt: serverTimestamp() });
      });
      setDraft(key, { quantity: 1 });
      setFeedback(quantity + " peça(s) registrada(s): " + item.name + ".");
    });
  }

  async function completeItem(item) {
    const remaining = Math.max(0, number(item.planned) - (purchasedByKey.get(itemKey(item)) || 0));
    if (!remaining) return;
    await addEntry(item, { ...getDraft(itemKey(item)), quantity: remaining });
  }

  async function saveEntryEdit(entry) {
    if (!canEdit) return;
    const quantity = Number(editDraft.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) return alert("Quantidade inválida.");
    await withAction(async () => {
      const ref = planReference();
      const entryRef = doc(db, "users", uid, "purchaseEntries", entry.id);
      await runTransaction(db, async transaction => {
        const [planSnapshot, entrySnapshot] = await Promise.all([transaction.get(ref), transaction.get(entryRef)]);
        if (!entrySnapshot.exists()) throw new Error("Compra não encontrada.");
        const plan = planSnapshot.data();
        const current = savedItem(plan, entry);
        const next = validatePurchaseTotal(Number(current.planned), savedBought(current, entry), quantity - Number(entrySnapshot.data().quantity));
        transaction.update(entryRef, { quantity, supplier: String(editDraft.supplier || "").trim(), costPrice: Math.max(0,number(editDraft.costPrice)), updatedAt: serverTimestamp() });
        transaction.update(ref, { items: replaceItem(plan, entry, { purchasedQuantity: next }), updatedAt: serverTimestamp() });
      });
      setEditingEntry(null);
      setFeedback("Compra atualizada.");
    });
  }

  async function removeEntry(entry) {
    if (!canEdit || !window.confirm("Desfazer este registro de compra?")) return;
    await withAction(async () => {
      const ref = planReference();
      const entryRef = doc(db, "users", uid, "purchaseEntries", entry.id);
      await runTransaction(db, async transaction => {
        const [planSnapshot, entrySnapshot] = await Promise.all([transaction.get(ref), transaction.get(entryRef)]);
        if (!entrySnapshot.exists()) throw new Error("Compra não encontrada.");
        const plan = planSnapshot.data();
        const current = savedItem(plan, entry);
        const next = savedBought(current, entry) - Number(entrySnapshot.data().quantity);
        if (next < 0) throw new Error("O registro mudou. Atualize a página.");
        transaction.delete(entryRef);
        transaction.update(ref, { items: replaceItem(plan, entry, { purchasedQuantity: next }), updatedAt: serverTimestamp() });
      });
      setFeedback("Compra desfeita. A quantidade voltou à lista de pendentes.");
    });
  }

  const createNewPlan = useCallback(async (repair = false, automatic = false, proposedItems = generatedItems) => {
    if (!uid || readOnly || !plansServerReady || !dataReady || dataError || !proposedItems.length || creating.current || busy) return;
    if (!repair && activePlan?.items?.length && activePlan.status !== "finalizado" && !window.confirm("Criar outra lista? A lista atual e suas compras permanecerão salvas.")) return;
    creating.current = true;
    setCreatingPlan(true);
    try {
      const initialItems = proposedItems.map(item => ({ ...item, purchasedQuantity: 0 }));
      const planData = { name: "Lista de compras", status: "aberta", items: initialItems, generatedVersion: 2, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
      if (repair && activePlan && activePlan.status !== "finalizado" && entriesReady && entriesPlanId === activePlan?.id && planEntries.length === 0 && !activePlan.items?.length) {
        const ref = planReference();
        await runTransaction(db, async transaction => {
          const snapshot = await transaction.get(ref);
          if (!snapshot.exists() || snapshot.data().status === "finalizado" || snapshot.data().items?.length) throw new Error("A lista foi alterada. Atualize a página e tente novamente.");
          transaction.update(ref, { items: initialItems, generatedVersion: 2, updatedAt: serverTimestamp() });
        });
      } else if (repair && !activePlan) {
        const ref = doc(db, "users", uid, "purchasePlans", "lista-inicial-compras");
        await runTransaction(db, async transaction => {
          const snapshot = await transaction.get(ref);
          if (!snapshot.exists()) transaction.set(ref, planData);
        });
        setSelectedPlanId(ref.id);
      } else {
        const created = await addDoc(collection(db, "users", uid, "purchasePlans"), planData);
        setSelectedPlanId(created.id);
      }
      setFeedback("Lista preparada com os dados do estoque e das vendas.");
    } catch (error) {
      setFeedback("Não foi possível preparar a lista: " + error.message);
      if (!automatic) alert("Não foi possível salvar a lista: " + error.message);
    } finally { creating.current = false; setCreatingPlan(false); }
  }, [uid,readOnly,plansServerReady,dataReady,dataError,generatedItems,busy,activePlan,entriesReady,entriesPlanId,planEntries.length,planReference]);

  useEffect(() => {
    const empty = !activePlan || (activePlan.status !== "finalizado" && !activePlan.items?.length && entriesReady && entriesPlanId === activePlan?.id && !planEntries.length);
    if (!isActive || !uid || !plansServerReady || !dataReady || dataError || syncError || readOnly || !empty || !generatedItems.length || creatingPlan) return;
    const key = uid + ":" + (activePlan?.id || "primeira");
    if (autoAttempt.current === key) return;
    autoAttempt.current = key;
    void createNewPlan(true, true);
  }, [isActive, uid, plansServerReady, dataReady, dataError, syncError, readOnly, activePlan, entriesReady, entriesPlanId, planEntries.length, generatedItems, creatingPlan, createNewPlan]);

  async function addManualItem() {
    const product = products.find(p => p.id === manualId);
    const quantity = Number(manualQuantity);
    if (!product || !Number.isInteger(quantity) || quantity <= 0 || !dataReady || readOnly) return alert("Selecione uma mercadoria real e informe uma quantidade inteira.");
    const item = { productId: product.id, name: product.name || "Produto sem nome", code: product.code || "", size: String(product.size || "").trim(), category: product.category || "", brand: product.brand || product.marca || "", planned: quantity, suggested: 0, soldQuantity: sales.reduce((sum,sale) => sum + (sale.items || []).filter(saleItem => saleItem.productId === product.id).reduce((total,saleItem)=>total + Math.max(0,number(saleItem.quantity)),0),0), initialQuantity: getInitialQuantity(product).quantity, currentQuantity: Math.max(0,number(product.quantity)), basis: "Escolha manual", priority: "Manual", stockEntryConfirmed: false, purchasedQuantity: 0 };
    if (!activePlan || closed) { await createNewPlan(!activePlan,false,[...generatedItems.filter(p => itemKey(p) !== itemKey(item)),item]); return; }
    if (!canEdit) return;
    await withAction(async () => {
      const ref = planReference();
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(ref);
        const plan = snapshot.data();
        if (plan.status === "finalizado") throw new Error("Crie uma nova lista antes de adicionar mercadorias.");
        if ((plan.items || []).some(p => itemKey(p) === itemKey(item))) throw new Error("Esta mercadoria já está na lista. Ajuste o planejado no próprio item.");
        transaction.update(ref, {items:[...(plan.items || []),item],updatedAt:serverTimestamp()});
      });
      setManualId(""); setCatalogQuery(""); setManualQuantity(1); setShowAdd(false);
      setFeedback("Mercadoria adicionada à lista.");
    });
  }

  async function confirmStockEntry(item) {
    if (!activePlan || readOnly || !entriesReady || entriesPlanId !== activePlan.id || item.stockEntryConfirmed) return;
    const bought = purchasedByKey.get(itemKey(item)) || 0;
    if (bought <= 0 || bought < Number(item.planned)) return alert("Conclua a compra deste item antes de confirmar a entrada no estoque.");
    if (!window.confirm('Recebeu ' + bought + ' peça(s) de ' + item.name + '? Confirme apenas se a mercadoria já chegou ao estoque.')) return;
    await withAction(async () => {
      const ref = planReference();
      const productRef = doc(db, "users", uid, "products", item.productId);
      const movementId = "purchase-" + cleanId(activePlan.id) + "-" + cleanId(item.productId) + "-" + cleanId(item.size || "sem-tamanho");
      const movementRef = doc(db,"users",uid,"stockMovements",movementId);
      await runTransaction(db, async transaction => {
        const [planSnapshot, productSnapshot, movementSnapshot] = await Promise.all([transaction.get(ref), transaction.get(productRef), transaction.get(movementRef)]);
        if (!planSnapshot.exists() || !productSnapshot.exists() || movementSnapshot.exists()) throw new Error("Produto não encontrado ou entrada já confirmada.");
        const plan = planSnapshot.data();
        const current = savedItem(plan,item,true);
        const actual = savedBought(current,item);
        if (actual !== bought || actual < Number(current.planned)) throw new Error("As compras mudaram. Confira a quantidade novamente.");
        const previousQuantity = number(productSnapshot.data().quantity);
        transaction.update(productRef,{quantity:previousQuantity+actual,updatedAt:serverTimestamp()});
        transaction.set(movementRef,{productId:item.productId,productName:item.name,productCode:item.code || "",type:"entrada",quantity:actual,previousQuantity,newQuantity:previousQuantity+actual,reason:"Compra confirmada - " + (activePlan.name || "Lista"),purchasePlanId:activePlan.id,createdAt:serverTimestamp()});
        transaction.update(ref,{items:replaceItem(plan,item,{stockEntryConfirmed:true,stockEntryQuantity:actual,purchasedQuantity:actual}),updatedAt:serverTimestamp()});
      });
      setFeedback("Entrada confirmada no estoque.");
    });
  }

  async function finalizePlan() {
    if (!canEdit || !activePlan) return;
    if (totals.remaining > 0) return alert("Ainda faltam mercadorias. Registre as compras ou ajuste o planejado se decidiu não comprar.");
    if (!window.confirm("Finalizar a compra? O estoque só será alterado nas entradas que você confirmar separadamente.")) return;
    await withAction(async () => {
      const ref = planReference();
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(ref);
        const plan = snapshot.data();
        if ((plan.items || []).some(item => savedBought(item,item) < Number(item.planned))) throw new Error("Ainda existem mercadorias pendentes.");
        transaction.update(ref,{status:"finalizado",updatedAt:serverTimestamp()});
      });
      setPendingOnly(false);
      setFeedback("Compra finalizada. Confirme a entrada das mercadorias quando recebê-las.");
    });
  }

  function exportRows(includePending) {
    return items.map((item) => {
      const bought = purchasedByKey.get(itemKey(item)) || 0;
      return { ...item, bought, remaining: Math.max(0, number(item.planned) - bought) };
    }).filter((item) => !includePending || item.remaining > 0);
  }

  function exportExcel(pending) {
    const escape = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const rows = [["Mercadoria", "Código", "Tamanho", "Planejado", "Comprado", "Restante"], ...exportRows(pending).map((item) =>
      [item.name, item.code, item.size || "Não informado", item.planned, item.bought, item.remaining])];
    const table = rows.map((row) => `<Row>${row.map((cell) => `<Cell><Data ss:Type="String">${escape(cell)}</Data></Cell>`).join("")}</Row>`).join("");
    const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Lista compras"><Table>${table}</Table></Worksheet></Workbook>`;
    const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = pending ? "compras-pendentes.xls" : "lista-compras.xls";
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportPdf(pending) {
    const pdf = new jsPDF();
    pdf.setFontSize(16);
    pdf.text(pending ? "Lista de compras - Pendentes" : "Lista completa de compras", 14, 16);
    pdf.setFontSize(9);
    let y = 26;
    exportRows(pending).forEach((item) => {
      if (y > 280) { pdf.addPage(); y = 16; }
      pdf.text(`${item.name} (${item.code || "sem código"}) - Tam. ${item.size || "não informado"} | Planejado: ${item.planned} | Comprado: ${item.bought} | Restante: ${item.remaining}`, 14, y);
      y += 8;
    });
    pdf.save(pending ? "compras-pendentes.pdf" : "lista-compras.pdf");
  }

  const normalize = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const visibleItems = items.filter(item => {
    const bought = purchasedByKey.get(itemKey(item)) || 0;
    const product = products.find(p => p.id === item.productId);
    return (!pendingOnly || bought < number(item.planned)) && (!category || (item.category || product?.category) === category) && normalize([item.name,item.code,item.size,item.brand,product?.category].join(" ")).includes(normalize(query));
  });
  const catalogMatches = products.filter(product => normalize([product.name,product.code,product.size,product.category,product.brand].join(" ")).includes(normalize(catalogQuery))).slice(0,80);
  const pendingCount = items.filter(item => (purchasedByKey.get(itemKey(item)) || 0) < number(item.planned)).length;
  const isListReady = !!activePlan?.items?.length;

  return (
    <div className="purchase-restock purchase-compact">
      <div className="purchase-restock-header">
        <div><h2>Minha compra</h2><p>Marque as peças conforme for pegando. A lista salva o progresso automaticamente.</p></div>
        <button type="button" className="purchase-secondary" onClick={() => createNewPlan(false)} disabled={readOnly || creatingPlan || busy || !plansServerReady || !dataReady || !!dataError || !generatedItems.length}>Nova lista</button>
      </div>
      {plans.length > 1 && <label className="purchase-plan-select">Listas salvas
        <select value={activePlan?.id || ""} onChange={event => {setSelectedPlanId(event.target.value);setPendingOnly(true);setQuery("");setCategory("");}}>
          {plans.map((plan,index) => <option key={plan.id} value={plan.id}>{plan.name || "Lista"} · {plan.createdAt?.seconds ? new Date(plan.createdAt.seconds*1000).toLocaleString("pt-BR") : "Lista " + (plans.length-index)} · {plan.status === "finalizado" ? "Finalizada" : "Aberta"}</option>)}
        </select>
      </label>}
      {dataReady && <div className="purchase-source-summary">{products.length} mercadorias cadastradas · {sales.length} vendas analisadas · {generatedItems.length} sugestões atuais</div>}
      {(dataError || syncError) && <p className="purchase-notice purchase-error">{dataError || syncError}</p>}
      {readOnly && <p className="purchase-notice">Modo somente leitura. Nenhuma compra será registrada.</p>}
      {(!dataReady || !plansServerReady || (activePlan && !entriesReady)) && <p className="purchase-notice">Aguardando sincronização com o Firebase. Conecte-se à internet para gerar ou registrar a compra com segurança.</p>}
      {feedback && <p role="status" className="purchase-feedback">{feedback}</p>}
      {!isListReady && dataReady && plansReady ? <section className="purchase-suggestions">
        <h3>{creatingPlan ? "Preparando sua lista…" : "Recomendações para compra"}</h3>
        <p>Usa a quantidade inicial registrada, o estoque atual e as vendas. Sem quantidade inicial, utiliza a meta cadastrada ou a média de saída por viagem/período.</p>
        {generatedItems.length ? <><button type="button" className="purchase-add purchase-generate" onClick={() => createNewPlan(true)} disabled={readOnly || creatingPlan || !!dataError || !plansServerReady || (activePlan && !entriesReady)}>Gerar lista com {generatedItems.length} itens</button><div className="purchase-suggestion-table"><table><thead><tr><th>Mercadoria</th><th>Estoque</th><th>Vendido</th><th>Comprar</th></tr></thead><tbody>{generatedItems.slice(0,15).map(item => <tr key={itemKey(item)}><td><strong>{item.name}</strong><small>Tam. {item.size || "—"} · {item.priority}</small></td><td>{item.currentQuantity}</td><td>{item.soldQuantity}</td><td><strong>{item.planned}</strong></td></tr>)}</tbody></table></div></> : <p>Nenhum item com sugestão positiva. Você pode adicionar uma mercadoria cadastrada manualmente.</p>}
      </section> : null}
      {(isListReady || dataReady) && <div className="purchase-manual-add">
        <button type="button" className="purchase-secondary" onClick={() => setShowAdd(current => !current)} disabled={readOnly || busy || !dataReady || !plansServerReady || (!!activePlan && !entriesReady)}>{showAdd ? "Fechar inclusão" : "+ Adicionar mercadoria"}</button>
        {showAdd && <div className="purchase-manual-form"><label>Buscar produto<input value={catalogQuery} onChange={event => setCatalogQuery(event.target.value)} placeholder="Nome, código ou tamanho" /></label>
          <label>Mercadoria cadastrada<select value={manualId} onChange={event=>setManualId(event.target.value)}><option value="">Selecione</option>{catalogMatches.map(product => <option value={product.id} key={product.id}>{product.name} · Tam. {product.size || "—"} · {product.code || "sem código"}</option>)}</select></label>
          <label>Quantidade<input type="number" min="1" step="1" value={manualQuantity} onChange={event=>setManualQuantity(event.target.value)} /></label>
          <button type="button" className="purchase-add" disabled={!manualId || busy || creatingPlan} onClick={addManualItem}>Adicionar</button></div>}
      </div>}
      {isListReady && <>
        {activePlan.generatedVersion !== 2 && <p className="purchase-notice">Esta lista foi criada com o cálculo anterior. Para usar as sugestões atualizadas, toque em Nova lista. Suas compras anteriores permanecem salvas.</p>}
        <div className="purchase-totals purchase-totals-main">
          <div><span>Planejado</span><strong>{totals.planned}</strong></div>
          <div><span>Já comprado</span><strong>{totals.purchased}</strong></div>
          <div className="purchase-remaining-total"><span>Falta comprar</span><strong>{totals.remaining}</strong></div>
        </div>
        <div className="purchase-summary-line"><span>{totals.percent}% concluído · {pendingCount} mercadorias pendentes</span><span>Investido: {totals.invested.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</span></div>
        <div className="purchase-progress purchase-progress-main"><i style={{width:totals.percent + "%"}}/></div>
        {totals.excess > 0 && <p className="purchase-notice purchase-error">Existem {totals.excess} peças compradas acima do planejado em registros anteriores. Confira e ajuste a lista.</p>}
        {closed && <p className="purchase-notice">Lista finalizada. Você ainda pode confirmar a chegada de mercadorias ao estoque.</p>}
        <div className="purchase-filter-bar">
          <div className="purchase-filter-tabs"><button type="button" aria-pressed={pendingOnly} onClick={() => setPendingOnly(true)}>Pendentes ({pendingCount})</button><button type="button" aria-pressed={!pendingOnly} onClick={() => setPendingOnly(false)}>Todas / concluídas</button></div>
          <input aria-label="Buscar na lista" placeholder="Buscar nome, código, tamanho…" value={query} onChange={event=>setQuery(event.target.value)} />
          <select aria-label="Filtrar por categoria" value={category} onChange={event=>setCategory(event.target.value)}><option value="">Todas as categorias</option>{categories.map(cat=><option key={cat} value={cat}>{cat}</option>)}</select>
        </div>
        {!visibleItems.length && <p className="purchase-notice">{totals.remaining === 0 ? "Compra concluída! Abra Todas / concluídas para conferir os registros." : "Nenhuma mercadoria corresponde aos filtros."}</p>}
        <div className="purchase-items">
          {visibleItems.map(item => {
            const key = itemKey(item);
            const bought = purchasedByKey.get(key) || 0;
            const remaining = Math.max(0,number(item.planned)-bought);
            const draft = getDraft(key);
            const itemEntries = planEntries.filter(entry => itemKey(entry) === key);
            const editable = canEdit && !item.stockEntryConfirmed;
            return <article key={key} className={"purchase-card " + (remaining ? "" : "purchase-card-complete")}>
              <div className="purchase-card-title"><div><strong>{item.name}</strong><small>{item.code || "Sem código"} · Tam. {item.size || "não informado"}{item.category ? " · " + item.category : ""}</small></div><span className={"purchase-priority " + (remaining ? "" : "purchase-done")}>{remaining ? (item.priority || "Pendente") : "Concluído"}</span></div>
              <div className="purchase-item-metrics"><div><small>Pedir</small><b>{item.planned}</b></div><div><small>Já peguei</small><b>{bought}</b></div><div className="purchase-item-left"><small>Falta</small><b>{remaining}</b></div></div>
              <div className="purchase-item-history">Estoque ao planejar: {item.currentQuantity ?? "—"} · Vendidas: {item.soldQuantity ?? "—"}{item.initialQuantity != null ? " · Inicial: " + item.initialQuantity : ""}</div>
              <div className="purchase-progress"><i style={{width:(number(item.planned)?Math.min(100,bought/number(item.planned)*100):100)+"%"}}/></div>
              {remaining > 0 && !closed && <div className="purchase-quick-actions">
                <button type="button" className="purchase-add" disabled={!editable} onClick={() => addEntry(item,{...draft,quantity:1})}>Peguei +1</button>
                <button type="button" disabled={!editable || remaining<5} onClick={() => addEntry(item,{...draft,quantity:5})}>+5</button>
                <button type="button" disabled={!editable} onClick={() => completeItem(item)}>Pegar todas ({remaining})</button>
              </div>}
              {remaining > 0 && !closed && <div className="purchase-custom-qty"><label>Outra quantidade<input type="number" min="1" max={remaining} step="1" value={draft.quantity} onChange={event=>setDraft(key,{quantity:event.target.value})} /></label><button type="button" disabled={!editable || !Number.isInteger(Number(draft.quantity)) || Number(draft.quantity)<1 || Number(draft.quantity)>remaining} onClick={()=>addEntry(item)}>Registrar</button></div>}
              <details className="purchase-item-details"><summary>Detalhes, ajustar pedido e histórico</summary>
                {item.basis && <p className="purchase-item-history">Base: {item.basis}{item.targetQuantity != null ? " · Meta: " + item.targetQuantity : ""}</p>}
                <label>Quantidade planejada<input type="number" min={bought} step="1" key={key+":"+item.planned} defaultValue={item.planned} disabled={!editable} onBlur={event=>updatePlanned(item,event.target.value)} onKeyDown={event=>{if(event.key === "Enter")event.currentTarget.blur();}}/></label>
                {!closed && !item.stockEntryConfirmed && <div className="purchase-entry-fields"><label>Fornecedor (opcional)<input value={draft.supplier} onChange={event=>setDraft(key,{supplier:event.target.value})}/></label><label>Custo unitário (R$)<input type="number" min="0" step="0.01" value={draft.costPrice} onChange={event=>setDraft(key,{costPrice:event.target.value})}/></label></div>}
                <div className="purchase-entry-list">{itemEntries.map(entry => <div key={entry.id}>
                  {editingEntry === entry.id ? <><input type="number" min="1" value={editDraft.quantity ?? entry.quantity} onChange={event=>setEditDraft(current=>({...current,quantity:event.target.value}))}/><input value={editDraft.supplier ?? ""} onChange={event=>setEditDraft(current=>({...current,supplier:event.target.value}))}/><input type="number" min="0" step="0.01" value={editDraft.costPrice ?? 0} onChange={event=>setEditDraft(current=>({...current,costPrice:event.target.value}))}/><button type="button" disabled={!editable} onClick={()=>saveEntryEdit(entry)}>Salvar</button><button type="button" onClick={()=>setEditingEntry(null)}>Cancelar</button></> : <><span>{entry.quantity} un. · {entry.supplier || "Sem fornecedor"} · {number(entry.costPrice).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</span><button type="button" disabled={!editable} onClick={()=>{setEditingEntry(entry.id);setEditDraft({quantity:entry.quantity,supplier:entry.supplier || "",costPrice:entry.costPrice || 0});}}>Editar</button><button type="button" disabled={!editable} onClick={()=>removeEntry(entry)}>Desfazer</button></>}
                </div>)}</div>
              </details>
              {bought>0 && remaining===0 && <div className="purchase-card-actions"><strong>{item.stockEntryConfirmed ? "Entrada registrada" : "Aguardando chegada"}</strong><button type="button" disabled={busy || readOnly || !entriesReady || item.stockEntryConfirmed} onClick={()=>confirmStockEntry(item)}>{item.stockEntryConfirmed ? "Recebido" : "Confirmar entrada no estoque"}</button></div>}
            </article>;
          })}
        </div>
        <div className="purchase-finish-bar">
          <details className="purchase-export"><summary>Exportar lista / PDF</summary><div className="purchase-toolbar"><button type="button" onClick={()=>exportPdf(false)}>PDF completo</button><button type="button" onClick={()=>exportPdf(true)}>PDF pendentes</button><button type="button" onClick={()=>exportExcel(false)}>Excel completo</button><button type="button" onClick={()=>exportExcel(true)}>Excel pendentes</button></div></details>
          <button type="button" className="purchase-finalize" disabled={!canEdit || totals.remaining>0} onClick={finalizePlan}>{closed ? "Compra finalizada" : totals.remaining>0 ? "Faltam " + totals.remaining + " peças" : "Finalizar compra"}</button>
        </div>
      </>}
    </div>
  );
}
