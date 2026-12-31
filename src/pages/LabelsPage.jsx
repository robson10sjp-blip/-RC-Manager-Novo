import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase/config";
import { LuBluetooth, LuPrinter, LuTag, LuTrash2 } from "react-icons/lu";
import PageHeader from "../components/PageHeader.jsx";
import { createPrinter, labelText, normalizeLabel, validateQuantity } from "../domain/labelPrinting.js";
import "./LabelsPage.css";

const blank = { name: "", size: "", color: "", salePrice: "", code: "" };
const testLabel = { name: "Etiqueta de teste RC", size: "40", color: "Preto", salePrice: 150, code: "RC-TESTE" };

export default function LabelsPage() {
  const [products, setProducts] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [data, setData] = useState(blank);
  const [quantity, setQuantity] = useState("1");
  const [queue, setQueue] = useState([]);
  const [status, setStatus] = useState("");
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState("");
  const [printer] = useState(() => createPrinter());
  const supported = Boolean(globalThis.navigator?.bluetooth);
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    return onSnapshot(collection(db, "users", uid, "products"), snap => {
      setProducts(snap.docs.map(d => ({ ...d.data(), id: d.id })));
      setLoadError("");
    }, () => setLoadError("Não foi possível carregar os produtos. Você ainda pode fazer uma etiqueta avulsa."));
  }, []);
  useEffect(() => {
    const interval = setInterval(() => setConnected(printer.connected()), 1000);
    return () => clearInterval(interval);
  }, [printer]);
  const filtered = useMemo(() => products.filter(p => [p.name, p.size, p.color, p.code].some(v => String(v ?? "").toLowerCase().includes(search.toLowerCase()))).sort((a,b) => String(a.name).localeCompare(String(b.name),"pt-BR")), [products,search]);
  const total = queue.reduce((sum, item) => sum + item.quantity, 0);
  function selectProduct(id) {
    setSelected(id);
    const p = products.find(p => p.id === id);
    setData(p ? { name: p.name || "", size: p.size || "", color: p.color || "", salePrice: p.salePrice ?? "", code: p.code || "" } : blank);
    setQuantity("1"); setStatus("");
  }
  function change(field, value) { setData(old => ({ ...old, [field]: value })); }
  let preview;
  try { preview = labelText(data); } catch { preview = null; }
  async function connect() {
    setBusy(true); setStatus(""); setBusyText("Conectando...");
    try { const name = await printer.connect(); setConnected(true); setStatus("Conectada: " + (name || "PT260")); }
    catch (e) { setStatus(e.message || "Falha ao conectar."); }
    finally { setBusy(false); setBusyText(""); }
  }
  function addToQueue() {
    try {
      const item = normalizeLabel(data); const count = validateQuantity(quantity);
      if (total + count > 100) throw new Error("Limite de 100 etiquetas por lote.");
      setQueue(old => [...old, { data: item, quantity: count, id: crypto.randomUUID() }]);
      setStatus(count + " etiqueta(s) adicionada(s).");
    } catch(e) { setStatus(e.message); }
  }
  async function printJobs(jobs, clearQueue = false) {
    setBusy(true); setStatus(""); let sent = 0;
    const all = jobs.reduce((sum, j) => sum + j.quantity, 0);
    try {
      for (const job of jobs) {
        await printer.print(job.data, job.quantity, (n) => {
          setBusyText("Enviando " + (sent + n) + " de " + all);
        });
        sent += job.quantity;
        if (clearQueue) setQueue(old => old.filter(x => x.id !== job.id));
      }
      setStatus(sent + " etiqueta(s) enviada(s). Confira a impressão física.");
    } catch (e) {
      setStatus("Lote: " + sent + " etiquetas de itens completos. " + e.message + " Confira o papel antes de repetir.");
    } finally { setBusy(false); setBusyText(""); }
  }
  function printCurrent() {
    try { const item = normalizeLabel(data); const count = validateQuantity(quantity); printJobs([{ data: item, quantity: count }]); }
    catch(e) { setStatus(e.message); }
  }
  return <div className="rc-label-page">
    <PageHeader icon={LuTag} title="Etiquetas" description="Impressão térmica 50 × 40 mm" />
    <section className="rc-label-panel" aria-label="Impressora">
      <div className="rc-label-head"><LuBluetooth size={23} /><div><strong>XD210 / PT260</strong><span>{connected ? "Impressora conectada" : "Impressora desconectada"}</span></div></div>
      {!supported && <p>No iPhone, abra esta página no <a href="https://apps.apple.com/br/app/bluefy-web-ble-browser/id1492822055" target="_blank" rel="noreferrer">Bluefy</a>. Safari e Chrome no iPhone não oferecem conexão Web Bluetooth nativa.</p>}
      <div className="rc-label-actions">
        <button type="button" disabled={busy || !supported} onClick={connected ? () => { printer.disconnect(); setConnected(false); setStatus("Impressora desconectada."); } : connect}>{connected ? "Desconectar" : "Conectar impressora"}</button>
        <button type="button" className="rc-label-secondary" disabled={busy || !connected} onClick={() => printJobs([{ data: testLabel, quantity: 1 }])}>Imprimir teste</button>
      </div>
    </section>
    <div className="rc-label-grid">
      <section className="rc-label-panel">
        <h2><LuTag /> Preparar etiqueta</h2>
        {loadError && <p role="alert">{loadError}</p>}
        <label>Buscar no catálogo<input placeholder="Nome, tamanho ou código" value={search} onChange={e => setSearch(e.target.value)} disabled={busy} /></label>
        <label>Produto<select value={selected} onChange={e => selectProduct(e.target.value)} disabled={busy}>
          <option value="">Etiqueta avulsa</option>{selected && !filtered.some(p => p.id === selected) && <option value={selected}>Produto selecionado</option>}{filtered.map(p => <option key={p.id} value={p.id}>{p.name} · {p.size || "-"} · {p.code || "sem código"}</option>)}
        </select></label>
        <label>Nome do produto<input value={data.name} onChange={e => change("name", e.target.value)} disabled={busy} /></label>
        <div className="rc-label-fields"><label>Tamanho<input value={data.size} onChange={e => change("size", e.target.value)} disabled={busy} /></label><label>Cor<input value={data.color} onChange={e => change("color", e.target.value)} disabled={busy} /></label></div>
        <div className="rc-label-fields"><label>Preço de venda (R$)<input type="number" min="0" step="0.01" value={data.salePrice} onChange={e => change("salePrice", e.target.value)} disabled={busy} /></label><label>Quantidade<input type="number" min="1" max="100" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} disabled={busy} /></label></div>
        <label>Código do produto (QR)<input value={data.code} maxLength={36} onChange={e => change("code", e.target.value)} disabled={busy} /></label>
        <div className="rc-label-actions"><button type="button" disabled={busy || !connected} onClick={printCurrent}><LuPrinter /> Imprimir</button><button type="button" className="rc-label-secondary" disabled={busy} onClick={addToQueue}>Adicionar ao lote</button></div>
        <p className="rc-label-note">A impressão não altera o estoque, nem cadastra novas peças. O QR identifica o código do produto.</p>
      </section>
      <section className="rc-label-panel">
        <h2>Prévia · 50 × 40 mm</h2>
        <div className="rc-label-paper">
          <div className="rc-label-brand">RC CONFECÇÕES</div>
          <div className="rc-label-product">{preview?.nameLines[0] || "Nome do produto"}<br/>{preview?.nameLines[1] || ""}</div>
          <div className="rc-label-paper-body">
            <div><strong>{preview?.price || "R$ 0,00"}</strong><span>{preview?.sizeLine || "TAM: —"}</span><span>{preview?.colorLine || "COR: —"}</span></div>
            <div className="rc-label-qr">QR<br/>CODE</div>
          </div>
          <div className="rc-label-code">{preview?.code || "Código do produto"}</div>
        </div>
        <p className="rc-label-note">Representação do layout; o QR real será gerado pela impressora.</p>
        <h2>Lote · {total} etiquetas</h2>
        {!queue.length && <p>Nenhuma etiqueta no lote.</p>}
        {queue.map(item => <div className="rc-label-queue" key={item.id}><div><strong>{item.data.name}</strong><span>{item.data.size || "Sem tamanho"} · {item.quantity} etiquetas</span></div><button type="button" className="rc-label-secondary" aria-label="Remover item do lote" disabled={busy} onClick={() => setQueue(old => old.filter(x => x.id !== item.id))}><LuTrash2 /></button></div>)}
        <button type="button" disabled={busy || !connected || !queue.length} onClick={() => printJobs(queue, true)}><LuPrinter /> Imprimir lote</button>
      </section>
    </div>
    {(status || busyText) && <div className="rc-label-status" role="status" aria-live="polite">{busyText || status}</div>}
  </div>;
}
