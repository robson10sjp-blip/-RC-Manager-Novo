import { useCallback, useEffect, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, onSnapshot, onSnapshotsInSync } from "firebase/firestore";
import { auth, db } from "../firebase/config.js";
import { assertFirestoreWritable, isFirestoreReadOnly } from "../firebase/writePolicy.js";
import { offlineSaleStore } from "../services/offlineSaleStore.js";
import {
  commitOfflineSale, prepareOfflineSale, subtractPendingStock, synchronizeOfflineSales,
} from "../services/offlineSales.js";
import { raffleEnabled } from "../domain/raffle.js";
import { OfflineSalesContext } from "./offlineSales.js";

export default function OfflineSalesProvider({ children }) {
  const [userId, setUserId] = useState(null);
  const [queue, setQueue] = useState({ userId: null, entries: [] });
  const [inventory, setInventory] = useState({ products: [], saleIds: new Set() });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const syncLock = useRef(false);
  const saveLock = useRef(false);
  const entries = queue.userId === userId ? queue.entries : [];

  const refresh = useCallback(async (uid) => {
    const saved = await offlineSaleStore.list(uid);
    if (auth.currentUser?.uid === uid) {
      setQueue({ userId: uid, entries: saved });
      if (!saved.length) setNotice((current) => current ? "Vendas sincronizadas" : "");
    }
  }, []);

  const reportError = useCallback((failure) => {
    console.error("Erro na fila de vendas:", failure);
    setError(`Fila de vendas: ${failure.message}`);
  }, []);

  const sync = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid || !navigator.onLine || syncLock.current || isFirestoreReadOnly()) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      await synchronizeOfflineSales({
        userId: uid,
        store: offlineSaleStore,
        commit: (entry) => commitOfflineSale({ db, entry, raffleEnabled }),
        onChange: () => refresh(uid),
        isActive: () => navigator.onLine && auth.currentUser?.uid === uid,
      });
    } catch (failure) {
      reportError(failure);
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [refresh, reportError]);

  useEffect(() => {
    let stopSources = () => {};
    const stopAuth = onAuthStateChanged(auth, (user) => {
      stopSources();
      setUserId(user?.uid || null);
      setInventory({ products: [], saleIds: new Set() });
      setError("");
      setNotice("");
      if (!user) return;
      const uid = user.uid;
      let products = [];
      let saleIds = new Set();
      const stops = [
        onSnapshot(collection(db, "users", uid, "clients"), () => {}, reportError),
        onSnapshot(collection(db, "users", uid, "products"), (snapshot) => {
          products = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        }, reportError),
        onSnapshot(collection(db, "users", uid, "sales"), (snapshot) => {
          saleIds = new Set(snapshot.docs.map((item) => item.id));
        }, reportError),
        onSnapshotsInSync(db, () => {
          if (auth.currentUser?.uid === uid) setInventory({ products, saleIds });
        }),
      ];
      stopSources = () => stops.forEach((stop) => stop());
      refresh(uid).then(sync).catch(reportError);
    });
    const reconnect = () => {
      setOnline(navigator.onLine);
      void sync();
    };
    const reloadQueue = () => {
      const uid = auth.currentUser?.uid;
      if (uid) refresh(uid).catch(reportError);
    };
    const visible = () => {
      if (document.visibilityState === "visible") {
        reloadQueue();
        reconnect();
      }
    };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("rc-offline-sales") : null;
    if (channel) channel.onmessage = reloadQueue;
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(() => {
      reloadQueue();
      void sync();
    }, 30000);
    return () => {
      stopAuth();
      stopSources();
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, reportError, sync]);

  async function save(form, client) {
    assertFirestoreWritable();
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error("Você precisa entrar novamente no sistema.");
    if (saveLock.current) throw new Error("Aguarde o salvamento da venda anterior.");
    saveLock.current = true;
    try {
      const pending = await offlineSaleStore.list(uid);
      const products = subtractPendingStock(inventory.products, pending, inventory.saleIds);
      const entry = prepareOfflineSale({
        id: doc(collection(db, "users", uid, "sales")).id,
        userId: uid, form, client, products,
      });
      await offlineSaleStore.put(entry);
      setQueue({ userId: uid, entries: [...pending, entry] });
      setError("");
      setNotice("Salva no aparelho · Aguardando sincronização");
      if (typeof BroadcastChannel === "function") {
        const channel = new BroadcastChannel("rc-offline-sales");
        channel.postMessage("changed");
        channel.close();
      }
      void sync();
    } finally {
      saveLock.current = false;
    }
  }

  const projected = subtractPendingStock(inventory.products, entries, inventory.saleIds);
  const stock = new Map(projected.map((product) => [product.id, product.quantity]));
  return (
    <OfflineSalesContext.Provider value={{ entries, stock, save, sync }}>
      {userId && (
        <section className="readonly-banner" aria-label="Sincronização das vendas">
          <div role="status" aria-live="polite">
            {notice && <strong>{notice}<br /></strong>}
            {online ? "Conectado" : "Sem internet · usando dados carregados"} · {entries.length} venda(s) pendente(s)
            {syncing && " · Sincronizando..."}
          </div>
          {error && <p role="alert">{error}</p>}
          {entries.map((entry) => (
            <div key={entry.id}>
              {entry.sale.clientName} · {entry.sale.items.reduce((sum, item) => sum + item.quantity, 0)} peça(s)
              {entry.error && <p role="alert">{entry.error}</p>}
            </div>
          ))}
          {(entries.length > 0 || error) && (
            <button type="button" disabled={!online || syncing} onClick={() => {
              setError("");
              const uid = auth.currentUser?.uid;
              if (uid) refresh(uid).then(sync).catch(reportError);
            }}>Tentar novamente</button>
          )}
        </section>
      )}
      {children}
    </OfflineSalesContext.Provider>
  );
}

