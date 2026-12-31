import { useEffect, useState } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { onAuthStateChanged } from "firebase/auth";

import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import ClientsPage from "./pages/ClientsPage";
import ProductsPage from "./pages/ProductsPage";
import SalesPage from "./pages/SalesPage";
import StockPage from "./pages/StockPage";
import FinancePage from "./pages/FinancePage";
import IntelligencePage from "./pages/IntelligencePage";
import SuppliersPage from "./pages/SuppliersPage";
import ExpensesPage from "./pages/ExpensesPage.jsx";

import RafflePage from "./pages/RafflePage.jsx";
import { raffleEnabled } from "./domain/raffle.js";

import Layout from "./components/Layout";
import FinancialPrivacyProvider from "./context/FinancialPrivacyContext.jsx";
import OfflineSalesProvider from "./context/OfflineSalesProvider.jsx";
import { auth } from "./firebase/config.js";
import { getOfflineUnlockRecord } from "./services/offlineUnlock.js";

function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const [sessionUnlocked, setSessionUnlocked] = useState(false);
  const [offlineRecord, setOfflineRecord] = useState(null);
  const [checkingOfflineRecord, setCheckingOfflineRecord] = useState(false);
  const [offlineRecordError, setOfflineRecordError] = useState("");

  useEffect(() => {
    const stopAuth = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setCheckingAuth(false);
      if (!nextUser) {
        setOfflineRecord(null);
        setSessionUnlocked(false);
        return;
      }
      setCheckingOfflineRecord(true);
      try {
        const record = getOfflineUnlockRecord(nextUser.uid);
        setOfflineRecord(record);
        setOfflineRecordError("");
        setSessionUnlocked(Boolean(record && navigator.onLine));
      } catch (error) {
        console.error("Erro ao carregar desbloqueio offline:", error);
        setOfflineRecord(null);
        setOfflineRecordError("Não foi possível ler o acesso offline. Conecte-se à internet para entrar.");
        setSessionUnlocked(false);
      } finally {
        setCheckingOfflineRecord(false);
      }
    });
    const updateOnline = () => {
      const isOnline = navigator.onLine;
      setOnline(isOnline);
    };
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      stopAuth();
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  if (checkingAuth || (user && checkingOfflineRecord)) {
    return <div className="auth-checking" role="status">Verificando acesso...</div>;
  }

  function markOfflineConfigured(configuredUser) {
    const record = getOfflineUnlockRecord(configuredUser.uid);
    if (!record) throw new Error("O desbloqueio offline não foi salvo neste aparelho.");
    setOfflineRecord(record);
    setOfflineRecordError("");
    setSessionUnlocked(true);
  }

  if (user && !offlineRecord && !sessionUnlocked) {
    return (
      <LoginPage
        offlineAccount={user}
        offlineSetupRequired
        offlineSetupOnline={online}
        offlineRecordError={offlineRecordError}
        onOfflineConfigured={markOfflineConfigured}
      />
    );
  }

  if (!online && user && !sessionUnlocked) {
    return (
      <LoginPage
        offlineUnlockUser={user}
        offlineRecord={offlineRecord}
        offlineRecordError={offlineRecordError}
        onOfflineUnlock={() => setSessionUnlocked(true)}
      />
    );
  }

  if (!online && !user) {
    return <LoginPage offlineSetupRequired offlineSetupOnline={false} />;
  }

  return (
    <FinancialPrivacyProvider>
      <OfflineSalesProvider>
      <Routes>
        {/* Login */}
        <Route path="/" element={<LoginPage onOfflineConfigured={markOfflineConfigured} />} />

        {/* Área interna */}
        <Route element={<Layout />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/clientes" element={<ClientsPage />} />
          <Route path="/produtos" element={<ProductsPage />} />
          <Route path="/vendas" element={<SalesPage />} />
          {raffleEnabled && <Route path="/sorteios" element={<RafflePage />} />}
          <Route path="/estoque" element={<StockPage />} />
          <Route path="/financeiro" element={<FinancePage />} />
          <Route path="/despesas" element={<ExpensesPage />} />
          <Route path="/fornecedores" element={<SuppliersPage />} />
          <Route path="/inteligencia" element={<IntelligencePage />} />
        </Route>

        {/* Qualquer outra rota */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
      </OfflineSalesProvider>
    </FinancialPrivacyProvider>
  );
}

export default App;
