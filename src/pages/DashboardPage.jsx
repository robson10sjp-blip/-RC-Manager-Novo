import { useEffect, useMemo, useState } from "react";
import { LuLayoutDashboard } from "react-icons/lu";
import PageHeader from "../components/PageHeader.jsx";
import FinancialValue from "../components/FinancialValue.jsx";
import { useFinancialPrivacy } from "../context/financialPrivacy.js";
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { isFirestoreReadOnly } from "../firebase/writePolicy.js";

import { auth, db } from "../firebase/config";
import {
  calculateConsolidatedReceivables,
  calculateTripFinancialSummary,
} from "../domain/sales";
import {
  getPayableBalance,
  summarizePayables,
} from "../domain/payables";
import { toDate } from "../utils/dates";
import { getSaleDate } from "../domain/saleTrip.js";
import TripPeriodFilter from "../components/TripPeriodFilter.jsx";
import useTripScope from "../hooks/useTripScope.js";
import {
  buildTripOptions,
  getTripSelectionLabel,
  filterRecordsByTrip,
} from "../domain/tripIdentity.js";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  LuBanknote,
  LuCalendarDays,
  LuClock3,
  LuPackage,
  LuReceipt,
  LuTrendingUp,
  LuUsers,
  LuWallet,
} from "react-icons/lu";
import "./DashboardPayables.css";
import "./DashboardPremium.css";
import { useOfflineSales } from "../context/offlineSales.js";
import {
  calculateSalesGoal,
  currentGoalPeriod,
  goalPeriodPreferenceKey,
  restoreGoalPeriod,
  parseSalesGoal,
  getSalesGoalKey,
  mergeConfirmedAndPendingSales,
} from "../domain/salesGoal.js";

export default function DashboardPage() {
  const { hidden: financialValuesHidden } = useFinancialPrivacy();
  const [clients, setClients] = useState([]);
  const [products, setProducts] = useState([]);
  const [sales, setSales] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [payables, setPayables] = useState([]);
  const [trips, setTrips] = useState([]);
  const [showSupplierPurchases, setShowSupplierPurchases] = useState(false);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState("");
  const [salesGoals, setSalesGoals] = useState({});
  const [goalPeriod, setGoalPeriod] = useState(currentGoalPeriod);
  const { year: goalYear, trip: goalTrip } = goalPeriod;
  const [goalDraft, setGoalDraft] = useState(null);
  const [goalsLoading, setGoalsLoading] = useState(true);
  const [goalPendingKeys, setGoalPendingKeys] = useState([]);
  const [goalsError, setGoalsError] = useState("");
  const readOnly = isFirestoreReadOnly();
  const [goalSaving, setGoalSaving] = useState(false);
  const [goalNotice, setGoalNotice] = useState("");
  const offlineSales = useOfflineSales();
  const pendingSales = useMemo(
    () => offlineSales?.entries || [],
    [offlineSales?.entries]
  );

  useEffect(() => {
    let unsubscribeClients = null;
    let unsubscribeProducts = null;
    let unsubscribeSales = null;
    let unsubscribeExpenses = null;
    let unsubscribePayables = null;
    let unsubscribeTrips = null;
    let unsubscribeSalesGoals = null;
    let authGeneration = 0;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      const generation = ++authGeneration;
      if (unsubscribeClients) unsubscribeClients();
      if (unsubscribeProducts) unsubscribeProducts();
      if (unsubscribeSales) unsubscribeSales();
      if (unsubscribeExpenses) unsubscribeExpenses();
      if (unsubscribePayables) unsubscribePayables();
      if (unsubscribeTrips) unsubscribeTrips();
      if (unsubscribeSalesGoals) unsubscribeSalesGoals();
      setUserId(user?.uid || "");
      setSalesGoals({});
      setGoalsLoading(Boolean(user));
      setGoalPendingKeys([]);
      setGoalsError("");
      setGoalDraft(null);
      setGoalNotice("");
      const currentPeriod = currentGoalPeriod();
      let restored = currentPeriod;
      if (user) {
        try {
          restored = restoreGoalPeriod(localStorage.getItem(goalPeriodPreferenceKey(user.uid, currentPeriod)), currentPeriod);
        } catch { /* Preference is optional; goals are stored in Firestore. */ }
      }
      setGoalPeriod(restored);
      setClients([]);
      setProducts([]);
      setSales([]);
      setExpenses([]);
      setPayables([]);
      setTrips([]);
      setShowSupplierPurchases(false);
      setLoading(Boolean(user));

      if (!user) {
        setLoading(false);
        return;
      }

      const clientsReference = collection(
        db,
        "users",
        user.uid,
        "clients"
      );

      const productsReference = collection(
        db,
        "users",
        user.uid,
        "products"
      );

      const salesReference = collection(
        db,
        "users",
        user.uid,
        "sales"
      );

      unsubscribeClients = onSnapshot(
        clientsReference,
        (snapshot) => {
          if (generation !== authGeneration) return;
          const list = snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          }));

          setClients(list);
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar clientes:", error);
        }
      );

      unsubscribeProducts = onSnapshot(
        productsReference,
        (snapshot) => {
          if (generation !== authGeneration) return;
          const list = snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          }));

          setProducts(list);
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar produtos:", error);
        }
      );

      unsubscribeSales = onSnapshot(
        salesReference,
        (snapshot) => {
          if (generation !== authGeneration) return;
          const list = snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          }));

          list.sort((first, second) => {
            const firstDate =
              getSaleDate(first)?.getTime() ||
              0;
            const secondDate =
              getSaleDate(second)?.getTime() ||
              0;
            return secondDate - firstDate;
          });

          setSales(list);
          setLoading(false);
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar vendas:", error);
          setLoading(false);
        }
      );

      unsubscribeExpenses = onSnapshot(
        collection(db, "users", user.uid, "expenses"),
        (snapshot) => {
          if (generation !== authGeneration) return;
          setExpenses(
            snapshot.docs.map((document) => ({
              id: document.id,
              ...document.data(),
            }))
          );
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar despesas:", error);
        }
      );
      unsubscribePayables = onSnapshot(
        collection(db, "users", user.uid, "payables"),
        (snapshot) => {
          if (generation !== authGeneration) return;
          setPayables(
            snapshot.docs.map((document) => ({
              id: document.id,
              ...document.data(),
            }))
          );
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar contas a pagar:", error);
        }
      );
      unsubscribeTrips = onSnapshot(
        collection(db, "users", user.uid, "trips"),
        (snapshot) => {
          if (generation !== authGeneration) return;
          setTrips(snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          })));
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar viagens no Dashboard:", error);
        }
      );
      unsubscribeSalesGoals = onSnapshot(
        collection(db, "users", user.uid, "salesGoals"),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (generation !== authGeneration) return;
          const goals = {};
          snapshot.docs.forEach((goalDocument) => {
            goals[goalDocument.id] = Number(goalDocument.data().value || 0);
          });
          setSalesGoals(goals);
          setGoalPendingKeys(snapshot.docs.filter((entry) => entry.metadata.hasPendingWrites).map((entry) => entry.id));

          setGoalsLoading(false);
          setGoalsError("");
        },
        (error) => {
          if (generation !== authGeneration) return;
          console.error("Erro ao carregar metas de vendas:", error);
          setGoalsLoading(false);
          setGoalsError("Não foi possível consultar suas metas. Verifique a conexão e reabra o painel.");
        }
      );
    });

    return () => {
      unsubscribeAuth();
      authGeneration += 1;

      if (unsubscribeClients) unsubscribeClients();
      if (unsubscribeProducts) unsubscribeProducts();
      if (unsubscribeSales) unsubscribeSales();
      if (unsubscribeExpenses) unsubscribeExpenses();
      if (unsubscribePayables) unsubscribePayables();
      if (unsubscribeTrips) unsubscribeTrips();
      if (unsubscribeSalesGoals) unsubscribeSalesGoals();
    };
  }, []);

  const financialTripOptions = useMemo(
    () => buildTripOptions({
      trips,
      sales,
      payables,
      expenses,
      report: true,
    }),
    [expenses, payables, sales, trips]
  );
  const tripScope = useTripScope("dashboard", financialTripOptions);
  const tripFilter = tripScope.selection;
  const tripOptions = tripScope.options;
  const selectedSales = useMemo(
    () => {
      if (tripFilter === "all") return sales;
      return filterRecordsByTrip(sales, tripFilter, tripScope.filterOptions);
    },
    [sales, tripScope.filterOptions, tripFilter]
  );
  const selectedExpenses = useMemo(
    () =>
      filterRecordsByTrip(expenses, tripFilter, tripScope.filterOptions),
    [expenses, tripScope.filterOptions, tripFilter]
  );
  const selectedPayables = useMemo(
    () => filterRecordsByTrip(payables, tripFilter, tripScope.filterOptions),
    [payables, tripScope.filterOptions, tripFilter]
  );
  const goalKey = getSalesGoalKey(goalYear, goalTrip);
  const goalPending = goalPendingKeys.includes(goalKey);
  const goalSaved = Object.hasOwn(salesGoals, goalKey);
  // Preserve the previously displayed legacy target, but never write it automatically.
  const legacyGoal = !goalSaved && goalKey === "trip-2026-4";
  const goalValue = salesGoals[goalKey] ?? (legacyGoal ? 130000 : 0);
  const goalSales = useMemo(() => {
    const allSales = mergeConfirmedAndPendingSales(sales, pendingSales);
    return filterRecordsByTrip(
      allSales,
      `trip-${goalYear}-${goalTrip}`,
      tripScope.filterOptions
    );
  }, [goalTrip, goalYear, pendingSales, sales, tripScope.filterOptions]);
  const goalResult = useMemo(
    () => calculateSalesGoal({ goal: goalValue, sales: goalSales }),
    [goalSales, goalValue]
  );
  const goalYears = useMemo(
    () => [...new Set([2026, goalYear, ...tripScope.years, ...Object.keys(salesGoals).map((id) => Number(id.match(/^trip-(\d{4})-[1-4]$/)?.[1])).filter(Boolean)])].sort((first, second) => second - first),
    [goalYear, salesGoals, tripScope.years]
  );

  function formatGoalDraft(value) {
    return value
      ? value.toLocaleString("pt-BR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      : "";
  }

  function selectGoalPeriod(year, trip) {
    const next = { year, trip };
    setGoalPeriod(next);
    setGoalDraft(null);
    setGoalNotice("");
    if (userId) {
      try {
        localStorage.setItem(goalPeriodPreferenceKey(userId, currentGoalPeriod()), JSON.stringify(next));
      } catch { /* The view preference is optional. */ }
    }
  }

  async function saveSalesGoal(event) {
    event.preventDefault();
    if (!userId || readOnly || goalsLoading || goalsError || !navigator.onLine) {
      setGoalNotice("Conecte-se à internet e abra o sistema oficial para salvar a meta.");
      return;
    }
    const value = parseSalesGoal(goalDraft ?? formatGoalDraft(goalValue));
    if (value === null) {
      setGoalNotice("Informe uma meta positiva válida, por exemplo 150.000,00.");
      return;
    }

    setGoalSaving(true);
    setGoalNotice("");
    try {
      await setDoc(doc(db, "users", userId, "salesGoals", goalKey), {
        value,
        tripYear: goalYear,
        tripNumber: goalTrip,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      if (auth.currentUser?.uid !== userId) return;
      setSalesGoals((current) => ({ ...current, [goalKey]: value }));
      setGoalDraft(null);
      setGoalNotice("Meta salva na nuvem para esta viagem.");
    } catch (error) {
      console.error("Erro ao salvar meta de vendas:", error);
      setGoalNotice("Não foi possível salvar a meta. Tente novamente com internet.");
    } finally {
      setGoalSaving(false);
    }
  }

  const tripFinancials = useMemo(
    () => calculateTripFinancialSummary(
      selectedSales,
      selectedExpenses,
      products,
      selectedPayables
    ),
    [products, selectedExpenses, selectedPayables, selectedSales]
  );
  const payableSummary = useMemo(
    () => summarizePayables(payables),
    [payables]
  );

  const dashboard = useMemo(() => {
    const today = new Date();

    const startOfToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate()
    );

    const startOfTomorrow = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + 1
    );

    const startOfMonth = new Date(
      today.getFullYear(),
      today.getMonth(),
      1
    );

    const totalClients = clients.length;

    const totalPieces = products.reduce(
      (sum, product) => sum + Number(product.quantity || 0),
      0
    );

    const lowStockProducts = products.filter(
      (product) => Number(product.quantity || 0) <= 3
    );

    const outOfStockProducts = products.filter(
      (product) => Number(product.quantity || 0) <= 0
    );

    const tripScopedClients =
      tripFilter === "all"
        ? clients
        : clients.map((client) => ({ ...client, totalDebt: 0 }));
    const receivables = calculateConsolidatedReceivables(
      tripScopedClients,
      selectedSales
    );
    const totalPending = receivables.totalPending;
    const pendingSales = selectedSales.filter(
      (sale) => Number(sale.pendingAmount || 0) > 0
    ).length;
    let receivedThisMonth = 0;
    let selectedSalesToday = 0;
    let sold = 0;
    let received = 0;

    for (const sale of selectedSales) {
      const amountPaid = Number(sale.amountPaid || 0);
      const total = Number(sale.total || 0);
      const saleDate = getSaleDate(sale);
      sold += total;
      received += amountPaid;

      if (
        saleDate &&
        saleDate >= startOfToday &&
        saleDate < startOfTomorrow
      ) {
        selectedSalesToday += total;
      }

      if (saleDate && saleDate >= startOfMonth) {
        receivedThisMonth += amountPaid;
      }
    }

    const debtorClients = receivables.clients
      .filter((client) => client.totalPending > 0)
      .map((client) => ({
        clientId: client.clientId,
        clientName: client.clientName,
        pending: client.totalPending,
      }));

    if (receivables.unassignedPending > 0) {
      debtorClients.push({
        clientId: "unassigned",
        clientName: "Vendas sem cliente vinculado",
        pending: receivables.unassignedPending,
      });
    }
    debtorClients.sort((first, second) => second.pending - first.pending);

    const priorities = [];

    debtorClients.slice(0, 5).forEach((client) => {
      priorities.push({
        id: `debt-${client.clientId}`,
        type: "debt",
        title: client.clientName,
        subtitle: `Saldo pendente de ${formatCurrency(client.pending)}`,
        badge: "Cobrança",
        badgeColor: "#dc2626",
        badgeBackground: "#fee2e2",
      });
    });

    lowStockProducts.slice(0, 5).forEach((product) => {
      priorities.push({
        id: `stock-${product.id}`,
        type: "stock",
        title: product.name || "Produto",
        subtitle: `Apenas ${Number(product.quantity || 0)} unidade(s) em estoque`,
        badge: "Estoque baixo",
        badgeColor: "#ca8a04",
        badgeBackground: "#fef9c3",
      });
    });

    return {
      totalClients,
      totalPieces,
      lowStockCount: lowStockProducts.length,
      outOfStockCount: outOfStockProducts.length,
      salesToday: selectedSalesToday,
      sold,
      received,
      salesCount: selectedSales.length,
      tripExpenses: tripFinancials.expenses,
      tripPersonalWithdrawals: tripFinancials.personalWithdrawals,
      tripEstimatedProfit: tripFinancials.estimatedProfit,
      tripCostDataComplete: tripFinancials.hasCompleteCostData,
      tripCashFlow: tripFinancials.cashFlow,
      supplierPayments: tripFinancials.supplierPayments,
      supplierPurchases: tripFinancials.supplierPurchases,
      totalPending,
      pendingSales,
      receivedThisMonth,
      debtorClients,
      priorities,
    };
  }, [clients, products, selectedSales, tripFinancials, tripFilter]);

  function formatCurrency(value) {
    return Number(value || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  }

  const displayedSupplierPurchases = useMemo(
    () => selectedPayables.filter((payable) => payable.purchaseType !== "operational"),
    [selectedPayables]
  );

  function formatDate(date) {
    return date.toLocaleDateString("pt-BR");
  }

  const todayText = formatDate(new Date());

  const kpis = [
    { label: "Vendido", value: formatCurrency(dashboard.sold), Icon: LuBanknote, tone: "navy" },
    { label: "Recebido", value: formatCurrency(dashboard.received), Icon: LuWallet, tone: "green" },
    { label: "Pendente", value: formatCurrency(dashboard.totalPending), Icon: LuClock3, tone: "gold" },
    { label: "Vendas", value: dashboard.salesCount, Icon: LuReceipt, tone: "slate" },
    { label: "Despesas vinculadas", value: formatCurrency(dashboard.tripExpenses), Icon: LuTrendingUp, tone: "red" },
  ];

  const secondaryMetrics = [
    {
      label: "Lucro estimado",
      value: dashboard.tripCostDataComplete
        ? formatCurrency(dashboard.tripEstimatedProfit)
        : "Dados de custo incompletos",
    },
    { label: "Fluxo de caixa", value: formatCurrency(dashboard.tripCashFlow) },
    { label: "Retirada pessoal", value: formatCurrency(dashboard.tripPersonalWithdrawals) },
    { label: "Pagamentos a fornecedores", value: formatCurrency(dashboard.supplierPayments) },
    {
      label: "Compras de mercadorias da viagem",
      value: formatCurrency(dashboard.supplierPurchases),
    },
  ];

  const compositionData = [
    { name: "Recebido", value: Math.max(dashboard.received, 0), color: "#15803d" },
    { name: "Pendente", value: Math.max(dashboard.totalPending, 0), color: "#b8892f" },
  ];

  const tripComparison = tripOptions.map((trip) => {
    const tripSales = filterRecordsByTrip(sales, trip.id, tripOptions);
    const sold = tripSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
    const received = tripSales.reduce((sum, sale) => sum + Number(sale.amountPaid || 0), 0);
    return {
      name: getTripSelectionLabel(trip, tripOptions),
      Vendido: sold,
      Recebido: received,
      Pendente: Math.max(sold - received, 0),
    };
  });

  const compactCurrency = (value) =>
    Number(value || 0).toLocaleString("pt-BR", {
      notation: "compact",
      maximumFractionDigits: 1,
    });

  return (
    <div className="dash">
      <PageHeader
        icon={LuLayoutDashboard}
        title="Dashboard"
        description="Gestão inteligente da RC Confecções"
      >
        <div className="dash-date">
          <LuCalendarDays aria-hidden="true" />
          {todayText}
        </div>
      </PageHeader>

      {loading ? (
        <div className="dash-loading">
          <strong>Carregando informações...</strong>
        </div>
      ) : (
        <>
          <section className="dash-panel">
            <div className="dash-panel-head">
              <div>
                <h2>Resultado das vendas por viagem</h2>
              </div>

              <TripPeriodFilter scope={tripScope} label="Dashboard" />
            </div>

            <div className="dash-kpis">
              {kpis.map(({ label, value, Icon, tone }) => (
                <article key={label} className={`dash-kpi dash-kpi-${tone}`}>
                  <span className="dash-kpi-icon"><Icon aria-hidden="true" /></span>
                  <span className="dash-kpi-label">{label}</span>
                  <strong>
                    {label === "Vendas" ? value : <FinancialValue>{value}</FinancialValue>}
                  </strong>
                </article>
              ))}
            </div>

            <section className="dash-sales-goal" aria-label="Meta de vendas">
              <div className="dash-sales-goal-heading">
                <div>
                  <span>Meta de vendas</span>
                  <h3>{goalTrip}ª viagem de {goalYear}</h3>
                </div>
                <form className="dash-sales-goal-editor" onSubmit={saveSalesGoal}>
                  <label>
                    Ano
                    <select
                      aria-label="Ano da meta de vendas"
                      value={goalYear}
                      disabled={goalSaving}
                      onChange={(event) => selectGoalPeriod(Number(event.target.value), goalTrip)}
                    >
                      {goalYears.map((year) => (
                        <option key={year} value={year}>{year}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Viagem
                    <select
                      aria-label="Viagem da meta de vendas"
                      value={goalTrip}
                      disabled={goalSaving}
                      onChange={(event) => selectGoalPeriod(goalYear, Number(event.target.value))}
                    >
                      {[1, 2, 3, 4].map((number) => (
                        <option key={number} value={number}>{number}ª viagem</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Valor da meta
                    <input
                      aria-label="Valor da meta de vendas"
                      inputMode="decimal"
                      value={goalDraft ?? formatGoalDraft(goalValue)}
                      placeholder="Ex.: 150.000,00"
                      disabled={goalSaving || goalsLoading || readOnly || Boolean(goalsError)}
                      onChange={(event) => { setGoalDraft(event.target.value); setGoalNotice(""); }}
                    />
                  </label>
                  <button type="submit" disabled={goalSaving || goalsLoading || readOnly || Boolean(goalsError)}>
                    {goalSaving ? "Salvando..." : "Salvar meta"}
                  </button>
                </form>
              </div>

              <div className="dash-sales-goal-grid">
                <div>
                  <span>Valor da meta</span>
                  <strong><FinancialValue>{formatCurrency(goalResult.target)}</FinancialValue></strong>
                </div>
                <div>
                  <span>Total já vendido</span>
                  <strong><FinancialValue>{formatCurrency(goalResult.sold)}</FinancialValue></strong>
                </div>
                <div>
                  <span>Percentual atingido</span>
                  <strong>{goalResult.percentage.toLocaleString("pt-BR", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}%</strong>
                </div>
                <div>
                  <span>{goalResult.achieved ? "Valor excedente" : "Valor que falta"}</span>
                  <strong className={goalResult.achieved ? "dash-goal-achieved" : ""}>
                    <FinancialValue>{formatCurrency(goalResult.achieved ? goalResult.exceeded : goalResult.remaining)}</FinancialValue>
                  </strong>
                </div>
              </div>

              <div
                className="dash-sales-goal-progress"
                role="progressbar"
                aria-label={`Meta de vendas atingida em ${goalResult.percentage.toFixed(2)} por cento`}
                aria-valuemin="0"
                aria-valuemax={goalResult.target || 100}
                aria-valuenow={Math.min(goalResult.sold, goalResult.target)}
              >
                <span
                  className={goalResult.achieved ? "dash-sales-goal-progress-achieved" : ""}
                  style={{ width: `${Math.min(goalResult.percentage, 100)}%` }}
                />
              </div>
              {goalsLoading ? (
                <p className="dash-sales-goal-status" role="status">Carregando meta salva...</p>
              ) : goalsError ? (
                <p className="dash-sales-goal-status" role="alert">{goalsError}</p>
              ) : !goalSaved && !legacyGoal ? (
                <p className="dash-sales-goal-status">Defina a meta desta viagem e toque em Salvar meta.</p>
              ) : goalResult.achieved ? (
                <p className="dash-sales-goal-status dash-sales-goal-status-achieved">
                  Meta atingida · excedente de <FinancialValue>{formatCurrency(goalResult.exceeded)}</FinancialValue>
                </p>
              ) : (
                <p className="dash-sales-goal-status">
                  Faltam <FinancialValue>{formatCurrency(goalResult.remaining)}</FinancialValue> para atingir a meta.
                </p>
              )}
              {pendingSales.length > 0 && (
                <p className="dash-sales-goal-status">
                  {pendingSales.length} venda(s) aguardando sincronização está(ão) incluída(s) sem repetir vendas já confirmadas.
                </p>
              )}
              {!goalsLoading && !goalsError && legacyGoal && <p className="dash-sales-goal-status">Meta anterior pré-definida. Salve para registrar na nuvem.</p>}
              {!goalsLoading && !goalsError && goalSaved && <p className="dash-sales-goal-status">{goalPending ? "Meta aguardando sincronização." : "Meta registrada para esta viagem."}</p>}
              {goalNotice && <p className="dash-sales-goal-status" role="status">{goalNotice}</p>}
            </section>

            <div className="dash-secondary">
              {secondaryMetrics.map(({ label, value }) =>
                label === "Compras de mercadorias da viagem" ? (
                  <button
                    key={label}
                    type="button"
                    className="dash-purchase-card"
                    aria-expanded={showSupplierPurchases}
                    onClick={() => setShowSupplierPurchases((current) => !current)}
                  >
                    <span>{label}</span>
                    <strong><FinancialValue>{value}</FinancialValue></strong>
                    <small>{showSupplierPurchases ? "Ocultar compras" : "Clique para ver compras"}</small>
                  </button>
                ) : (
                  <div key={label}>
                    <span>{label}</span>
                    <strong><FinancialValue>{value}</FinancialValue></strong>
                  </div>
                )
              )}
            </div>

            {showSupplierPurchases && (
              <section className="dash-purchase-detail" aria-label="Compras de mercadorias da viagem">
                <div className="dash-purchase-detail-heading">
                  <div>
                    <h3>Compras de mercadorias da viagem</h3>
                    <p>
                      {tripFilter === "all" ? "Total geral, todos os anos." : `Período: ${tripScope.label}.`}
                      {" "}Inclui compras ainda não pagas.
                    </p>
                  </div>
                  <button type="button" onClick={() => setShowSupplierPurchases(false)}>
                    Fechar
                  </button>
                </div>
                {displayedSupplierPurchases.length === 0 ? (
                  <p className="dash-purchase-empty">Nenhuma compra de mercadoria nesta seleção.</p>
                ) : (
                  <div className="dash-purchase-list">
                    {displayedSupplierPurchases
                      .slice()
                      .sort((first, second) =>
                        (toDate(second.purchaseDate)?.getTime() || 0) -
                        (toDate(first.purchaseDate)?.getTime() || 0)
                      )
                      .map((payable) => (
                        <article key={payable.id}>
                          <div>
                            <strong>{payable.supplierName || "Fornecedor não informado"}</strong>
                            <span>{payable.description || "Compra de mercadorias"}</span>
                          </div>
                          <span>{toDate(payable.purchaseDate)?.toLocaleDateString("pt-BR") || "Data não informada"}</span>
                          <span>Total <FinancialValue>{formatCurrency(payable.totalAmount)}</FinancialValue></span>
                          <span>Pago <FinancialValue>{formatCurrency(payable.paidAmount)}</FinancialValue></span>
                          <strong>Saldo <FinancialValue>{formatCurrency(getPayableBalance(payable))}</FinancialValue></strong>
                        </article>
                      ))}
                  </div>
                )}
              </section>
            )}

          </section>

          <div className="dash-grid">
            <section className="dash-panel dash-chart-wide">
              <h2>Comparativo entre viagens</h2>
              <div className="dash-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={tripComparison} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7ee" />
                    <XAxis dataKey="name" tickLine={false} axisLine={false} />
                    <YAxis
                      tickFormatter={financialValuesHidden ? () => "••••" : compactCurrency}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                    />
                    <Tooltip
                      formatter={(value) =>
                        financialValuesHidden ? "••••••" : formatCurrency(value)
                      }
                    />
                    <Bar dataKey="Vendido" fill="#0f1b33" isAnimationActive={false} radius={[6, 6, 0, 0]} />
                    <Bar dataKey="Recebido" fill="#15803d" isAnimationActive={false} radius={[6, 6, 0, 0]} />
                    <Bar dataKey="Pendente" fill="#b8892f" isAnimationActive={false} radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="dash-legend">
                <span><i style={{ background: "#0f1b33" }} />Vendido</span>
                <span><i style={{ background: "#15803d" }} />Recebido</span>
                <span><i style={{ background: "#b8892f" }} />Pendente</span>
              </div>
            </section>

            <section className="dash-panel">
              <h2>Recebido x pendente</h2>
              <div className="dash-chart dash-chart-donut">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={compositionData}
                      dataKey="value"
                      innerRadius="62%"
                      outerRadius="90%"
                      paddingAngle={2}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {compositionData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) =>
                        financialValuesHidden ? "••••••" : formatCurrency(value)
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="dash-donut-center">
                  <span>Recebido</span>
                  <strong>
                    {financialValuesHidden
                      ? "••••••"
                      : dashboard.sold > 0
                      ? `${Math.round((dashboard.received / dashboard.sold) * 100)}%`
                      : "—"}
                  </strong>
                </div>
              </div>
              <div className="dash-legend">
                <span><i style={{ background: "#15803d" }} />Recebido</span>
                <span><i style={{ background: "#b8892f" }} />Pendente</span>
              </div>
            </section>

            <section className="dash-panel dash-mini-column">
              <article className="dash-mini">
                <span className="dash-kpi-icon"><LuUsers aria-hidden="true" /></span>
                <div>
                  <span>Total de clientes</span>
                  <strong>{dashboard.totalClients}</strong>
                </div>
              </article>
              <article className="dash-mini">
                <span className="dash-kpi-icon"><LuPackage aria-hidden="true" /></span>
                <div>
                  <span>Peças em estoque</span>
                  <strong>{dashboard.totalPieces}</strong>
                </div>
              </article>
            </section>
          </div>

          <section className="dashboard-payables">
            <div className="dashboard-payables-heading">
              <div>
                <p>Fornecedores</p>
                <h2>Contas a pagar</h2>
                <span>Visão geral das obrigações da empresa, independente do filtro de viagem acima.</span>
              </div>
              <a href="/financeiro">Abrir Financeiro</a>
            </div>
            <div className="dashboard-payables-metrics">
              <article><span>Total a pagar</span><strong><FinancialValue>{formatCurrency(payableSummary.totalToPay)}</FinancialValue></strong></article>
              <article><span>Contas vencidas</span><strong>{payableSummary.overdueCount} · <FinancialValue>{formatCurrency(payableSummary.overdueTotal)}</FinancialValue></strong></article>
              <article><span>A vencer em 30 dias</span><strong>{payableSummary.upcomingCount} · <FinancialValue>{formatCurrency(payableSummary.upcomingTotal)}</FinancialValue></strong></article>
              <article><span>Total pago</span><strong><FinancialValue>{formatCurrency(payableSummary.totalPaid)}</FinancialValue></strong></article>
            </div>
            <div className="dashboard-payables-upcoming">
              <h3>Próximos vencimentos</h3>
              {payableSummary.upcomingItems.length ? (
                payableSummary.upcomingItems.slice(0, 5).map((item) => (
                  <p key={`${item.payableId}-${item.identification}-${item.dueDate.getTime()}`}>
                    <strong>{item.dueDate.toLocaleDateString("pt-BR")}</strong> · {item.supplierName} · {item.method === "cheque" ? "Cheque" : "Parcela"} {item.identification ? `#${item.identification}` : ""} · <FinancialValue>{formatCurrency(item.amount)}</FinancialValue>
                  </p>
                ))
              ) : (
                <p>Nenhum vencimento previsto para os próximos 30 dias.</p>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
