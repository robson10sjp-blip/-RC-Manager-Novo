import { useEffect, useState } from "react";
import { LuGift } from "react-icons/lu";
import { collection, doc, getDocsFromServer, onSnapshot, query, serverTimestamp, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../firebase/config.js";
import { isFirestoreReadOnly } from "../firebase/writePolicy.js";
import { runTransaction } from "../firebase/firestoreAccess.js";
import { useOfflineSales } from "../context/offlineSales.js";
import { chooseRaffleWinner, formatRaffleNumber, RAFFLE_CITIES, raffleCandidates } from "../domain/raffle.js";
import PageHeader from "../components/PageHeader.jsx";
import "./RafflePage.css";

export default function RafflePage() {
  const [userId, setUserId] = useState("");
  const [campaigns, setCampaigns] = useState({});
  const [sales, setSales] = useState([]);
  const [ready, setReady] = useState(false);
  const [cityKey, setCityKey] = useState(RAFFLE_CITIES[0].key);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { entries } = useOfflineSales();
  const readOnly = isFirestoreReadOnly();
  const campaign = campaigns[cityKey];
  const city = RAFFLE_CITIES.find((item) => item.key === cityKey);
  const participants = raffleCandidates(sales, cityKey);

  useEffect(() => {
    let stop = () => {};
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      stop();
      setUserId(user?.uid || "");
      setCampaigns({});
      setSales([]);
      setReady(false);
      if (!user) return;
      const failed = (failure) => {setReady(false); setError(failure.message);};
      const stops = [
        onSnapshot(collection(db, "users", user.uid, "raffleCities"), {includeMetadataChanges:true}, (snapshot) => {
          setCampaigns(Object.fromEntries(snapshot.docs.map((item) => [item.id, item.data()])));
          setReady(!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites);
        }, failed),
        onSnapshot(query(collection(db, "users", user.uid, "sales"), where("raffleNumber", ">", 0)), (snapshot) => {
          setSales(snapshot.docs.map((item) => ({...item.data(), id:item.id})));
        }, failed),
      ];
      stop = () => stops.forEach((close) => close());
    });
    return () => {unsubscribe(); stop();};
  }, []);

  async function activate() {
    if (!window.confirm("Confirma que a campanha possui autorização e regulamento aplicáveis? A partir de agora, as novas vendas desta cidade poderão participar.")) return;
    setBusy(true);
    setError("");
    try {
      const ref = doc(db, "users", userId, "raffleCities", cityKey);
      await runTransaction(db, async (tx) => {
        const snapshot = await tx.get(ref);
        if (snapshot.exists()) throw new Error("A campanha desta cidade já foi iniciada.");
        tx.set(ref, {status:"open", startedAt:serverTimestamp(), nextNumber:1, lastSaleId:""});
      });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function draw() {
    if (entries.length) {setError("Sincronize todas as vendas pendentes antes do sorteio."); return;}
    if (!window.confirm("Todas as vendas desta cidade estão sincronizadas em todos os aparelhos? O encerramento é definitivo e não haverá novo sorteio.")) return;
    setBusy(true);
    setError("");
    try {
      const ref = doc(db, "users", userId, "raffleCities", cityKey);
      const candidatesQuery = query(collection(db, "users", userId, "sales"), where("raffleCityKey", "==", cityKey));
      const readCandidates = async () => raffleCandidates((await getDocsFromServer(candidatesQuery)).docs.map((item) => ({...item.data(),id:item.id})), cityKey);
      if (!(await readCandidates()).length) throw new Error("Nenhuma venda elegível encontrada.");
      // O fechamento e a emissão de números disputam o mesmo documento, serializando as operações.
      await runTransaction(db, async (tx) => {
        const snapshot = await tx.get(ref);
        if (!snapshot.exists() || snapshot.data().winner) throw new Error("Esta cidade já tem um resultado.");
        if (snapshot.data().status === "open") tx.update(ref, {status:"closed",closedAt:serverTimestamp()});
      });
      const candidates = await readCandidates();
      const winner = chooseRaffleWinner(candidates);
      await runTransaction(db, async (tx) => {
        const snapshot = await tx.get(ref);
        const sale = await tx.get(doc(db, "users", userId, "sales", winner.id));
        if (!snapshot.exists() || snapshot.data().status !== "closed" || snapshot.data().winner) throw new Error("O resultado já foi registrado ou a campanha não foi encerrada.");
        if (!sale.exists() || sale.data().raffleNumber !== winner.raffleNumber || sale.data().raffleCityKey !== cityKey) throw new Error("Participante não está mais disponível.");
        tx.update(ref, {winner:{saleId:winner.id, number:winner.raffleNumber, clientName:sale.data().clientName || ""},candidateCount:candidates.length,drawnAt:serverTimestamp()});
      });
    } catch (failure) {setError(failure.message);}
    finally {setBusy(false);}
  }

  const blocked = !userId || !ready || readOnly || busy;
  return (
    <div className="rf-page">
      <PageHeader icon={LuGift} title="Sorteios RC" description="Um número por nova venda, com resultado separado por cidade." />
      <section className="rf-prize"><span>PRÊMIO NO VALOR DE</span><strong>R$ 500,00</strong><small>Somente vendas novas após a ativação da respectiva cidade.</small></section>
      <section className="rf-panel">
        <h2>Cidade</h2>
        <div className="rf-cities">{RAFFLE_CITIES.map((item) => <button type="button" key={item.key} className={cityKey===item.key?"rf-selected":""} onClick={()=>{setCityKey(item.key);setError("");}} disabled={busy}>{item.label}</button>)}</div>
        <div className="rf-heading"><div><h2>{city.label}</h2><p>{campaign?.winner ? "Resultado registrado" : campaign?.status==="closed" ? "Encerrado · resultado pendente" : campaign?.status==="open" ? "Campanha ativa" : "Ainda não iniciada"}</p></div><strong>{participants.length} número(s)</strong></div>
        {!campaign && <button type="button" className="rf-primary" disabled={blocked} onClick={activate}>Ativar campanha desta cidade</button>}
        {campaign && !campaign.winner && <button type="button" className="rf-primary" disabled={blocked || !participants.length || Boolean(entries.length)} onClick={draw}>{campaign.status==="closed"?"Registrar resultado":"Encerrar e sortear"}</button>}
        {campaign?.winner && <div className="rf-winner"><span>GANHADOR · {campaign.candidateCount} participante(s)</span><strong>{formatRaffleNumber(campaign.winner.number)}</strong><h3>{campaign.winner.clientName}</h3><small>Resultado definitivo</small></div>}
        {!ready && <p>Conecte-se à internet para confirmar a situação do sorteio.</p>}
        {entries.length > 0 && <p>Existem vendas aguardando sincronização neste aparelho.</p>}
        {error && <p role="alert" className="rf-error">{error}</p>}
      </section>
      <section className="rf-panel">
        <h2>Números emitidos</h2>
        {!participants.length ? <p>Nenhuma venda participante nesta cidade.</p> : <div className="rf-table"><table><thead><tr><th>Número</th><th>Cliente</th><th>Venda</th></tr></thead><tbody>{participants.map((sale) => <tr key={sale.id}><td><strong>{formatRaffleNumber(sale.raffleNumber)}</strong></td><td>{sale.clientName}</td><td>{sale.id.slice(-6)}</td></tr>)}</tbody></table></div>}
        <p className="rf-note">O número é emitido ao sincronizar a venda. As vendas pendentes de outros aparelhos precisam ser sincronizadas antes de encerrar a campanha.</p>
      </section>
    </div>
  );
}
