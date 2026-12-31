import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import PageHeader from "../components/PageHeader.jsx";
import PageSectionNav from "../components/PageSectionNav.jsx";
import usePageSection from "../hooks/usePageSection.js";
import { onAuthStateChanged } from "firebase/auth";
import {
  getDocs,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from "firebase/firestore";

import { auth, db } from "../firebase/config";
import {
  addDoc,
  deleteDoc,
  runTransaction,
  updateDoc,
} from "../firebase/firestoreAccess";
import { useNavigate } from "react-router-dom";
import {
  displayCpf,
  displayPhone,
  formatCpf,
  DEFAULT_CLIENT_DDD,
  formatClientDdd,
  formatLocalPhone,
  splitClientPhone,
  composeClientPhone,
  isValidCpf,
  normalizePersonName,
} from "../domain/clientFields";
import {
  CLIENT_CITIES,
  getCanonicalClientCity,
  getClientCityDisplay,
  getClientCityKey,
  normalizeSearchText,
} from "../domain/clientCities";
import {
  CLIENT_CLASSIFICATIONS,
  resolveClientClassification,
} from "../domain/clientClassification.js";
import { toDate, toDateInputValue } from "../utils/dates";
import {
  buildClientVisitSummary,
  buildClientVisitHistory,
  hasGiftForTrip,
  resolveClientTripVisitStatus,
  validateGiftQuantity,
  calculateGiftCost,
} from "../domain/clientRecords";
import {
  CLIENT_GIFT_WRITES_ENABLED,
  CLIENT_VISIT_WRITES_ENABLED,
  cancelClientGift,
  recordClientGift,
  recordClientVisit,
} from "../services/clientRecords";
import { isFirestoreReadOnly } from "../firebase/writePolicy";
import {
  LuBanknote,
  LuCamera,
  LuChevronDown,
  LuHistory,
  LuMapPin,
  LuMessageCircle,
  LuPencil,
  LuPhone,
  LuPlus,
  LuSearch,
  LuShoppingBag,
  LuTriangleAlert,
  LuUsers,
  LuWallet,
} from "react-icons/lu";
import {
  analyzeLegacyBalances,
  calculateConsolidatedReceivables,
  isSaleOverdue,
  prepareSaleReceipt,
} from "../domain/sales";
import { getSalePendingAmount } from "../domain/financeReceivables";
import ReceiptViewer from "../components/receipts/ReceiptViewer.jsx";
import FinancialValue from "../components/FinancialValue.jsx";
import { SalePeopleSummary } from "../components/SalePeople.jsx";
import TripSelector from "../components/TripSelector.jsx";
import TripPeriodFilter from "../components/TripPeriodFilter.jsx";
import useTripScope, { useViewState } from "../hooks/useTripScope.js";
import useClientTrips from "../hooks/useClientTrips.js";
import { getSaleDate } from "../domain/saleTrip.js";
import { buildTripOptions, filterRecordsByTrip, getRecordTripId, getTripOptionLabel } from "../domain/tripIdentity.js";
import { findClientTripVisit } from "../domain/clientRecords.js";
import { photoFieldsToForm, findClientMatches, duplicateDecisionKey } from "../domain/clientPhoto.js";
import { prepareClientPhoto, readClientPhoto } from "../services/clientPhoto.js";
import "./ClientsPremium.css";

const emptyForm = {
  name: "",
  nickname: "",
  phoneDdd: DEFAULT_CLIENT_DDD,
  phone: "",
  cpf: "",
  city: "",
  street: "",
  number: "",
  district: "",
  totalDebt: "",
  notes: "",
};

export default function ClientsPage() {
  const sections = usePageSection();
  const [userId, setUserId] = useState("");
  const [clients, setClients] = useState([]);
  const [sales, setSales] = useState([]);
  const [clientViewMode, setClientViewMode] = useState("all");
  const [pregoClientIds, setPregoClientIds] = useState(new Set());
  const [pregoError, setPregoError] = useState("");
  const [classificationFilter, setClassificationFilter] = useState("all");
  const [classificationEditorId, setClassificationEditorId] = useState(null);
  const [classificationError, setClassificationError] = useState("");
  const [visitCity, setVisitCity] = useState("");
  const [visitTripName, setVisitTripName] = useState("");
  const [visitTripId, setVisitTripId] = useState("");
  const [actionDate, setActionDate] = useState(() => toDateInputValue(new Date()));
  const [visitStatusFilter, setVisitStatusFilter] = useState("unvisited");
  const { trips, visits: visitRecords, loading: loadingTrips, error: tripLoadError } = useClientTrips(userId);
  const [visitError, setVisitError] = useState("");
  const [giftClient, setGiftClient] = useState(null);
  const [giftProducts, setGiftProducts] = useState([]);
  const [giftRecords, setGiftRecords] = useState([]);
  const [giftProductId, setGiftProductId] = useState("");
  const [giftQuantity, setGiftQuantity] = useState("1");
  const [giftError, setGiftError] = useState("");
  const [giftDataReady, setGiftDataReady] = useState({ products: false, gifts: false });
  const [giftTrip, setGiftTrip] = useState(null);
  const [savingClientRecord, setSavingClientRecord] = useState(false);
  const clientRecordLock = useRef(false);
  const giftLock = useRef(false);
  const giftOperationId = useRef(null);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [searchText, setSearchText] = useViewState("clients:search", "");
  const [cityFilter, setCityFilter] = useViewState("clients:city", "all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [selectedReceiptSale, setSelectedReceiptSale] = useState(null);
  const navigate = useNavigate();
  const [loadingClients, setLoadingClients] = useState(true);
  const [clientListAvailable, setClientListAvailable] = useState(false);
  const [clientsFromCache, setClientsFromCache] = useState(true);
  const [duplicateDecision, setDuplicateDecision] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoMode, setPhotoMode] = useState(false);
  const [photoReading, setPhotoReading] = useState(false);
  const [photoPreview, setPhotoPreview] = useState("");
  const [photoWarnings, setPhotoWarnings] = useState([]);
  const [photoError, setPhotoError] = useState("");
  const [photoSaved, setPhotoSaved] = useState("");
  const photoInput = useRef(null);
  const photoRequest = useRef(null);
  const saveClientLock = useRef(false);
  useEffect(() => () => photoRequest.current?.abort(), []);
  const [receivingClientId, setReceivingClientId] = useState(null);
  const receivingClientLock = useRef(false);

  useEffect(() => {
    let unsubscribeClients = null;
    let unsubscribeSales = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeClients) {
        unsubscribeClients();
        unsubscribeClients = null;
      }
      if (unsubscribeSales) {
        unsubscribeSales();
        unsubscribeSales = null;
      }

      setClients([]);
      setClientListAvailable(false);
      setClientsFromCache(true);
      setDuplicateDecision("");
      setSales([]);
      setUserId(user?.uid || "");
      setPregoClientIds(new Set());
      setVisitCity("");
      setVisitTripId("");
      setVisitTripName("");
      setVisitError("");
      setGiftClient(null);
      setGiftTrip(null);
      setGiftRecords([]);
      setGiftProducts([]);
      giftOperationId.current = null;
      setGiftClient(null);

      if (!user) {
        setLoadingClients(false);
        return;
      }

      setLoadingClients(true);

      const clientsReference = collection(
        db,
        "users",
        user.uid,
        "clients"
      );

      unsubscribeClients = onSnapshot(
        clientsReference,
        { includeMetadataChanges: true },
        (snapshot) => {
          const clientsList = snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          }));

          clientsList.sort((firstClient, secondClient) =>
            String(firstClient.name || "").localeCompare(
              String(secondClient.name || ""),
              "pt-BR"
            )
          );

          setClients(clientsList);
          setClientListAvailable(true);
          setClientsFromCache(snapshot.metadata.fromCache);
          setLoadingClients(false);
        },
        (error) => {
          console.error("Erro ao carregar clientes:", error);
          setClientListAvailable(false);
          alert(`Erro ao carregar clientes: ${error.message}`);
          setLoadingClients(false);
        }
      );

      unsubscribeSales = onSnapshot(
        collection(db, "users", user.uid, "sales"),
        (snapshot) => {
          setSales(
            snapshot.docs.map((document) => ({
              id: document.id,
              ...document.data(),
            }))
          );
        },
        (error) => {
          console.error("Erro ao carregar compras dos clientes:", error);
          alert(`Erro ao carregar compras dos clientes: ${error.message}`);
        }
      );
    });

    return () => {
      unsubscribeAuth();

      if (unsubscribeClients) {
        unsubscribeClients();
      }
      if (unsubscribeSales) {
        unsubscribeSales();
      }
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      return undefined;
    }

    return onSnapshot(
      collection(db, "users", userId, "pregoClients"),
      (snapshot) => {
        setPregoClientIds(
          new Set(
            snapshot.docs
              .filter((document) => document.data().active)
              .map((document) => document.id)
          )
        );
        setPregoError("");
      },
      (error) => {
        console.error("Erro ao carregar Clientes Prego:", error);
        setPregoError(
          `Não foi possível carregar Clientes Prego: ${error.message}`
        );
      }
    );
  }, [userId]);

  useEffect(() => {
    if (!userId || !giftClient) {
      return undefined;
    }

    let unsubscribeProducts = () => {};
    let unsubscribeGifts = () => {};
    unsubscribeProducts = onSnapshot(
      collection(db, "users", userId, "products"),
      (snapshot) => {
        setGiftProducts(
          snapshot.docs.map((document) => ({
            id: document.id,
            ...document.data(),
          }))
        );
        setGiftDataReady((current) => ({ ...current, products: true }));
      },
      (error) => {
        console.error("Erro ao carregar produtos para brindes:", error);
        setGiftError(`Não foi possível carregar o estoque: ${error.message}`);
      }
    );
    unsubscribeGifts = onSnapshot(
      collection(db, "users", userId, "clientGifts"),
      (snapshot) => {
        setGiftRecords(
          snapshot.docs
            .map((document) => ({
              id: document.id,
              ...document.data(),
            }))
            .filter((gift) => gift.clientId === giftClient.id)
            .sort(
              (first, second) =>
                (toDate(second.giftDate)?.getTime() || 0) -
                (toDate(first.giftDate)?.getTime() || 0)
            )
        );
        setGiftDataReady((current) => ({ ...current, gifts: true }));
      },
      (error) => {
        console.error("Erro ao carregar brindes da cliente:", error);
        setGiftError(`Não foi possível carregar o histórico de brindes: ${error.message}`);
      }
    );

    return () => {
      unsubscribeProducts();
      unsubscribeGifts();
    };
  }, [giftClient, userId]);

  const salesByClient = useMemo(() => {
    const byClient = new Map();

    for (const sale of sales) {
      if (!sale.clientId) continue;

      const current = byClient.get(sale.clientId) || {
        count: 0,
        pending: 0,
        sales: [],
      };

      current.count += 1;
      current.pending += getSalePendingAmount(sale);
      current.sales.push(sale);
      byClient.set(sale.clientId, current);
    }

    for (const purchases of byClient.values()) {
      purchases.sales.sort((first, second) => {
        const firstDate = getSaleDate(first)?.getTime() || 0;
        const secondDate = getSaleDate(second)?.getTime() || 0;
        return secondDate - firstDate;
      });
    }

    return byClient;
  }, [sales]);

  const reconciliation = useMemo(
    () => analyzeLegacyBalances(clients, sales),
    [clients, sales]
  );

  const reconciliationCandidates = useMemo(
    () => reconciliation.filter((entry) => entry.needsReview),
    [reconciliation]
  );
  const legacyOnlyCount = reconciliation.filter(
    (entry) => entry.hasLegacyOnly
  ).length;
  const purchasesOnlyCount = reconciliation.filter(
    (entry) => entry.hasPurchasesOnly
  ).length;

  const receivables = useMemo(
    () => calculateConsolidatedReceivables(clients, sales),
    [clients, sales]
  );

  const knownTrips = useMemo(
    () => buildTripOptions({ trips, visits: visitRecords }),
    [trips, visitRecords]
  );
  const purchaseTrips = useMemo(
    () => buildTripOptions({ sales, salesOnly: true }),
    [sales]
  );
  const tripScope = useTripScope("clients", purchaseTrips);
  const visitQuery = useTripScope("clients:visits", [...knownTrips, ...purchaseTrips]);
  const visitSelection = visitQuery.selection === "all" ? `year-${visitQuery.year}` : visitQuery.selection;
  const allVisitTrips = visitSelection.startsWith("year-");
  const tripFilter = tripScope.selection;
  const setTripFilter = tripScope.setSelection;
  const scopedSales = useMemo(() => filterRecordsByTrip(sales, tripFilter, tripScope.filterOptions),
    [sales, tripFilter, tripScope.filterOptions]);

  const clientRows = useMemo(() => {
    const tripsByClient = new Map();
    const addTrips = (list) => {
      for (const sale of list) {
        if (!sale.clientId) continue;
        const set = tripsByClient.get(sale.clientId) || new Set();
        set.add(getRecordTripId(sale) || "unassigned");
        tripsByClient.set(sale.clientId, set);
      }
    };
    addTrips(scopedSales);

    const balances = new Map(
      receivables.clients.map((entry) => [entry.clientId, entry])
    );

    return clients.map((client) => {
      const balance = balances.get(client.id);
      const openSales = balance?.sales || [];
      const overdueSales = openSales.filter((sale) =>
        isSaleOverdue(sale.dueDate, sale.pendingAmount)
      );
      const totalPending = balance?.totalPending || 0;
      const status =
        totalPending <= 0
          ? "paid"
          : overdueSales.length > 0
            ? "overdue"
            : "open";

      return {
        client,
        totalPending,
        legacyBalance: balance?.legacyBalance || 0,
        salesPending: balance?.salesPending || 0,
        overdueCount: overdueSales.length,
        undatedCount: openSales.filter((sale) => !toDate(sale.dueDate)).length,
        status,
        trips: tripsByClient.get(client.id) || new Set(),
      };
    });
  }, [clients, receivables, scopedSales]);

  const cities = useMemo(
    () =>
      [
        ...new Map(
          [
            ...CLIENT_CITIES,
            ...clients
              .map((client) => String(client.city || "").trim())
              .filter(Boolean),
          ].map((city) => [getClientCityKey(city), getClientCityDisplay(city)])
        ).values(),
      ].sort((first, second) => first.localeCompare(second, "pt-BR")),
    [clients]
  );

  const overdueClientsCount = clientRows.filter(
    (row) => row.status === "overdue"
  ).length;

  const filteredRows = useMemo(() => {
    const search = normalizeSearchText(searchText.trim());
    const searchDigits = search.replace(/\D/g, "");

    return clientRows.filter(({ client, status, trips }) => {
      const classification = resolveClientClassification(client, pregoClientIds);
      if (
        cityFilter !== "all" &&
        getClientCityKey(client.city) !== getClientCityKey(cityFilter)
      ) {
        return false;
      }
      if (statusFilter !== "all" && status !== statusFilter) return false;
      if (tripFilter !== "all" && trips.size === 0) return false;
      if (
        classificationFilter !== "all" &&
        classification !== classificationFilter
      ) {
        return false;
      }
      if (!search) return true;

      const textMatch = [
        client.name,
        client.nickname,
        client.cpf,
        getClientCityDisplay(client.city),
        client.phone,
        client.street,
        client.number,
        client.district,
        client.notes,
      ].some((field) =>
        normalizeSearchText(field).includes(search)
      );

      const digitMatch =
        searchDigits.length >= 3 &&
        [client.cpf, client.phone].some((field) =>
          String(field || "").replace(/\D/g, "").includes(searchDigits)
        );

      return textMatch || digitMatch;
    });
  }, [
    clientRows,
    searchText,
    cityFilter,
    statusFilter,
    tripFilter,
    classificationFilter,
    pregoClientIds,
  ]);

  const displayedRows = useMemo(() => {
    return clientViewMode === "prego"
      ? filteredRows.filter(
          ({ client }) =>
            resolveClientClassification(client, pregoClientIds) === "prego"
        )
      : filteredRows;
  }, [clientViewMode, filteredRows, pregoClientIds]);

  const pregoClassificationCount = clients.filter(
    (client) => resolveClientClassification(client, pregoClientIds) === "prego"
  ).length;

  const { rows: visitRows, counts: visitCounts } = useMemo(
    () => buildClientVisitSummary({
      clients, city: visitCity, tripId: visitSelection, visitRecords, sales, tripOptions: knownTrips,
    }),
    [clients, sales, visitCity, visitRecords, visitSelection, knownTrips]
  );
  const visitHistory = useMemo(() => buildClientVisitHistory({
    clients, city: visitCity, year: visitQuery.year, visitRecords, sales, tripOptions: knownTrips,
  }), [clients, visitCity, visitQuery.year, visitRecords, sales, knownTrips]);

  const visibleVisitRows = visitRows.filter(
    (entry) => entry.status === visitStatusFilter
  );

  const clientRecordWritesBlocked =
    !CLIENT_GIFT_WRITES_ENABLED || isFirestoreReadOnly();
  const visitWritesBlocked = !CLIENT_VISIT_WRITES_ENABLED || isFirestoreReadOnly() ||
    loadingTrips || Boolean(tripLoadError);
  const selectedClientGifts = giftRecords.filter(
    (gift) => gift.clientId === giftClient?.id
  );

  function renderVisitScope() {
    return (
      <div className="cl-visit-selectors">
        <label>
          Cidade da visita
          <select
            value={visitCity}
            disabled={savingClientRecord}
            onChange={(event) => {
              setVisitError("");
              setVisitCity(event.target.value);
            }}
          >
            <option value="">Selecione uma cidade</option>
            {cities.map((city) => (
              <option key={city} value={city}>{city}</option>
            ))}
          </select>
        </label>
        <TripPeriodFilter scope={{ ...visitQuery, selection: visitSelection }}
          label="Consulta de visitas" allowGeneral={false} />
        <TripSelector
          userId={userId}
          options={knownTrips}
          value={visitTripId}
          label="Viagem da marcação"
          disabled={savingClientRecord || loadingTrips || Boolean(tripLoadError)}
          onChange={(trip) => {
            setVisitError("");
            setVisitTripId(trip.id);
            setVisitTripName(trip.name);
          }}
        />
        <p role="status">Marcar em: {visitTripName || "Escolha a viagem da marcação"}</p>
      </div>
    );
  }

  function renderVisitAction(client) {
    const status = resolveClientTripVisitStatus({
      client, city: client.city, tripId: visitTripId, visitRecords, sales, tripOptions: knownTrips,
    });
    if (status === "bought") return <span className="cl-visit-bought">Comprou · {visitTripName}</span>;
    return <button type="button" className="cl-btn cl-btn-soft"
      disabled={savingClientRecord || visitWritesBlocked || !visitTripId}
      onClick={() => handleVisitStatus(client, status === "not_purchased" ? "unvisited" : "not_purchased")}>
      {status === "not_purchased" ? "Desfazer marcação" : "Não comprou"} · {visitTripName || "Escolha a viagem"}
    </button>;
  }

  const hasActiveFilters =
    searchText.trim() !== "" ||
    cityFilter !== "all" ||
    statusFilter !== "all" ||
    tripFilter !== "all" ||
    classificationFilter !== "all";

  function clearFilters() {
    setSearchText("");
    setCityFilter("all");
    setStatusFilter("all");
    setTripFilter("all");
    setClassificationFilter("all");
  }

  async function handleSaveClassification(client, classification) {
    if (clientRecordLock.current || isFirestoreReadOnly()) return;
    if (!userId) {
      alert("Entre novamente no sistema para classificar a cliente.");
      return;
    }

    clientRecordLock.current = true;
    setSavingClientRecord(true);
    setClassificationError("");
    try {
      await updateDoc(doc(db, "users", userId, "clients", client.id), {
        classification,
        classificationUpdatedAt: serverTimestamp(),
      });
      setClassificationEditorId(null);
    } catch (error) {
      console.error("Erro ao classificar cliente:", error);
      setClassificationError(
        `Não foi possível salvar a classificação: ${error.message}`
      );
    } finally {
      clientRecordLock.current = false;
      setSavingClientRecord(false);
    }
  }

  async function handleVisitStatus(client, status) {
    if (clientRecordLock.current || visitWritesBlocked) return;
    if (!visitTripId || visitTripId === "all" || visitTripId.startsWith("year-")) {
      setVisitError("Escolha a viagem da marcação antes de salvar.");
      return;
    }
    if (status === "not_purchased" && resolveClientTripVisitStatus({
      client, city: client.city, tripId: visitTripId, tripOptions: knownTrips, sales, visitRecords,
    }) === "bought") {
      setVisitError("Esta cliente já comprou na viagem da marcação.");
      return;
    }
    if (!actionDate) {
      alert("Selecione a data da visita.");
      return;
    }
    if (!client.city) {
      alert("Cadastre a cidade desta cliente antes de registrar a visita.");
      return;
    }
    if (!userId) {
      alert("Entre novamente no sistema para registrar a visita.");
      return;
    }

    clientRecordLock.current = true;
    setSavingClientRecord(true);
    setVisitError("");
    try {
      const existingVisit = findClientTripVisit({
        client, city: client.city, tripId: visitTripId, tripName: visitTripName,
        actionDate, visitRecords, tripOptions: knownTrips,
      });
      await recordClientVisit({
        db,
        userId,
        clientId: client.id,
        city: client.city,
        actionDate,
        tripId: visitTripId,
        tripName: visitTripName.trim(),
        status,
        existingRecord: existingVisit && Object.hasOwn(existingVisit, "tripId") ? existingVisit : null,
      });
    } catch (error) {
      console.error("Erro ao atualizar visita:", error);
      setVisitError(error.code === "permission-denied"
        ? "O Firebase recusou a gravação. Publique o firestore.rules atualizado para liberar visitas somente ao proprietário."
        : error.message);
    } finally {
      clientRecordLock.current = false;
      setSavingClientRecord(false);
    }
  }

  function handleOpenGift(client) {
    if (!actionDate || !client.city) {
      alert("Selecione uma data e cadastre a cidade da cliente antes de registrar um brinde.");
      return;
    }
    setGiftError("");
    setGiftRecords([]);
    setGiftProducts([]);
    setGiftDataReady({ products: false, gifts: false });
    setGiftTrip({ id: visitTripId, name: visitTripName, city: client.city, actionDate });
    setGiftProductId("");
    setGiftQuantity("1");
    giftOperationId.current = null;
    setGiftClient(client);
  }

  async function handleGiftSubmit(event) {
    event.preventDefault();
    if (giftLock.current || clientRecordWritesBlocked ||
      !giftDataReady.products || !giftDataReady.gifts) return;
    const product = giftProducts.find((entry) => entry.id === giftProductId);
    if (!giftClient || !product || !userId) {
      setGiftError("Selecione uma cliente e um produto cadastrado no estoque.");
      return;
    }

    try {
      validateGiftQuantity(giftQuantity, Number(product.quantity || 0));
    } catch (error) {
      setGiftError(error.message);
      return;
    }

    const alreadyGifted = hasGiftForTrip(
      giftRecords,
      giftTrip.name,
      giftTrip.city,
      giftTrip.id,
      knownTrips
    );
    const duplicateWarning = alreadyGifted
      ? "Esta cliente já recebeu um brinde nesta viagem. Deseja registrar outro mesmo assim?\n\n"
      : "";
    if (
      !window.confirm(
        `${duplicateWarning}Confirmar a entrega de ${giftQuantity} unidade(s) de ${product.name || "produto"} para ${giftClient.name}?`
      )
    ) {
      return;
    }

    if (!giftOperationId.current) {
      if (!globalThis.crypto?.randomUUID) {
        setGiftError("Este dispositivo não oferece um identificador seguro para registrar o brinde.");
        return;
      }
      giftOperationId.current = globalThis.crypto.randomUUID();
    }

    giftLock.current = true;
    setSavingClientRecord(true);
    setGiftError("");
    try {
      await recordClientGift({
        db,
        userId,
        operationId: giftOperationId.current,
        clientId: giftClient.id,
        productId: product.id,
        quantity: giftQuantity,
        tripId: giftTrip.id,
        tripName: giftTrip.name,
        tripCity: giftTrip.city,
        actionDate: giftTrip.actionDate,
      });
      setGiftProductId("");
      setGiftQuantity("1");
      giftOperationId.current = null;
    } catch (error) {
      console.error("Erro ao registrar brinde:", error);
      setGiftError(error.code === "permission-denied"
        ? "Entrega não confirmada. Confira o histórico e tente novamente com os mesmos dados; uma operação concorrente pode ter alterado o estoque. Se o bloqueio persistir, publique o firestore.rules atualizado para brindes."
        : error.message);
    } finally {
      giftLock.current = false;
      setSavingClientRecord(false);
    }
  }

  async function handleCancelGift(gift) {
    if (giftLock.current || clientRecordWritesBlocked) return;
    if (
      !window.confirm(
        "Cancelar este brinde e devolver a quantidade ao estoque?"
      )
    ) {
      return;
    }

    giftLock.current = true;
    setSavingClientRecord(true);
    setGiftError("");
    try {
      await cancelClientGift({ db, userId, gift });
    } catch (error) {
      console.error("Erro ao cancelar brinde:", error);
      setGiftError(error.code === "permission-denied"
        ? "Cancelamento não confirmado. Confira o histórico e tente novamente; outra sessão pode ter cancelado este brinde. Se o bloqueio persistir, publique o firestore.rules atualizado para brindes."
        : error.message);
    } finally {
      giftLock.current = false;
      setSavingClientRecord(false);
    }
  }

  function resetPhoto() {
    setDuplicateDecision("");
    photoRequest.current?.abort();
    photoRequest.current = null;
    setPhotoMode(false);
    setPhotoReading(false);
    setPhotoPreview("");
    setPhotoWarnings([]);
    setPhotoError("");
    setPhotoSaved("");
  }

  function chooseClientPhoto() {
    if (saving || photoReading || isFirestoreReadOnly() || !auth.currentUser) return;
    photoInput.current?.click();
  }

  async function handleClientPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    const owner = auth.currentUser;
    if (!file || !owner || saving || isFirestoreReadOnly() || photoRequest.current) return;
    openNewClientForm();
    setPhotoMode(true);
    setPhotoReading(true);
    const controller = new AbortController();
    photoRequest.current = controller;
    try {
      const image = await prepareClientPhoto(file);
      if (controller.signal.aborted) return;
      setPhotoPreview(image);
      const fields = await readClientPhoto(owner, image, controller.signal);
      if (controller.signal.aborted || auth.currentUser?.uid !== owner.uid) return;
      const result = photoFieldsToForm(fields);
      setForm(result.form);
      setPhotoWarnings(result.warnings);
    } catch (error) {
      if (!controller.signal.aborted) setPhotoError(error.message || "Não consegui ler a ficha. Preencha manualmente ou tire outra foto.");
    } finally {
      if (photoRequest.current === controller) {
        photoRequest.current = null;
        setPhotoReading(false);
      }
    }
  }

  function openNewClientForm() {
    resetPhoto();
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
    sections.select("form", { reset: true });
  }

  function handleQuickReceive(row) {
    if (salesByClient.has(row.client.id)) {
      navigate("/financeiro");
      return;
    }
    handleReceivePayment(row.client);
  }

  function handleNewSale(client) {
    navigate("/vendas", { state: { newSaleClientId: client.id } });
  }

  function handleChange(event) {
    const { name, value } = event.target;
    const isPersonName = name === "name" || name === "nickname";
    const hasTrailingSpace = isPersonName && /\s$/.test(value);

    const masked =
      name === "cpf" ? formatCpf(value)
      : name === "phoneDdd" ? value.replace(/\D/g, "").slice(0, 3)
      : name === "phone" ? formatLocalPhone(value)
      : isPersonName
        ? `${normalizePersonName(value)}${hasTrailingSpace ? " " : ""}`
      : value;

    setForm((current) => ({
      ...current,
      [name]: masked,
    }));
  }

  function clearForm() {
    resetPhoto();
    setForm(emptyForm);
    setEditingId(null);
    setShowForm(false);
    sections.select(clientViewMode === "prego" ? "prego" : "list");
  }
async function handleReceivePayment(client) {
  if (receivingClientLock.current) return;

  const user = auth.currentUser;

  if (!user) {
    alert("Você precisa entrar novamente no sistema.");
    return;
  }

  const currentBalance = Number(client.totalDebt || 0);

  if (salesByClient.has(client.id)) {
    alert(
      "Este cliente possui compras registradas. Para não misturar o saldo antigo com uma compra, registre cada recebimento na venda correspondente pela tela Financeiro."
    );
    return;
  }

  if (currentBalance <= 0) {
    alert("Este cliente já está com o saldo pago.");
    return;
  }

  receivingClientLock.current = true;
  const typedValue = window.prompt(
    `Saldo atual de ${client.name}: ${formatCurrency(
      currentBalance
    )}\n\nDigite o valor recebido:`
  );

  if (typedValue === null) {
    receivingClientLock.current = false;
    return;
  }

  const paymentValue = Number(
    typedValue.replace(",", ".").replace(/[^\d.-]/g, "")
  );

  if (!paymentValue || paymentValue <= 0) {
    alert("Digite um valor válido.");
    receivingClientLock.current = false;
    return;
  }

  if (paymentValue > currentBalance) {
    alert("O valor recebido não pode ser maior que o saldo.");
    receivingClientLock.current = false;
    return;
  }

  try {
    setReceivingClientId(client.id);

    const clientReference = doc(
      db,
      "users",
      user.uid,
      "clients",
      client.id
    );

    const paymentReference = doc(
      collection(
        db,
        "users",
        user.uid,
        "clients",
        client.id,
        "payments"
      )
    );
    await runTransaction(db, async (transaction) => {
      const clientSnapshot = await transaction.get(clientReference);

      if (!clientSnapshot.exists()) {
        throw new Error("Cliente não encontrado.");
      }

      const savedBalance = Number(
        clientSnapshot.data().totalDebt || 0
      );

      if (paymentValue > savedBalance) {
        throw new Error(
          `O saldo histórico atual é ${formatCurrency(savedBalance)}.`
        );
      }

      const updatedBalance = Math.max(
        savedBalance - paymentValue,
        0
      );

      transaction.update(clientReference, {
        totalDebt: updatedBalance,
        totalReceived:
          Number(clientSnapshot.data().totalReceived || 0) +
          paymentValue,
        status: updatedBalance === 0 ? "paid" : "partial",
        updatedAt: serverTimestamp(),
      });

      transaction.set(paymentReference, {
        value: paymentValue,
        previousBalance: savedBalance,
        remainingBalance: updatedBalance,
        createdAt: serverTimestamp(),
      });
    });

    alert(
      `Pagamento de ${formatCurrency(
        paymentValue
      )} registrado com sucesso!`
    );
  } catch (error) {
    console.error("Erro ao registrar pagamento:", error);
    alert(`Erro ao registrar pagamento: ${error.message}`);
  } finally {
    receivingClientLock.current = false;
    setReceivingClientId(null);
  }
}
async function handleShowHistory(client) {
  const user = auth.currentUser;

  if (!user) {
    alert("Você precisa entrar novamente no sistema.");
    return;
  }

  try {
    const paymentsReference = collection(
      db,
      "users",
      user.uid,
      "clients",
      client.id,
      "payments"
    );

    const paymentsQuery = query(
      paymentsReference,
      orderBy("createdAt", "desc")
    );

    const snapshot = await getDocs(paymentsQuery);

    if (snapshot.empty) {
      alert(`${client.name} ainda não possui pagamentos registrados.`);
      return;
    }

    const historyText = snapshot.docs
      .map((paymentDocument) => {
        const payment = paymentDocument.data();

        const date = payment.createdAt?.toDate
          ? payment.createdAt.toDate().toLocaleDateString("pt-BR")
          : "Data não informada";

        return `${date}
Pagamento: ${formatCurrency(payment.value)}
Saldo restante: ${formatCurrency(payment.remainingBalance)}`;
      })
      .join("\n\n");

    alert(`Histórico de ${client.name}\n\n${historyText}`);
  } catch (error) {
    console.error("Erro ao carregar histórico:", error);
    alert(`Erro ao carregar histórico: ${error.message}`);
  }
}
  async function handleSubmit(event) {
    event.preventDefault();
    if (saving || photoReading || saveClientLock.current || isFirestoreReadOnly()) return;


    const user = auth.currentUser;

    if (!user) {
      alert("Você precisa entrar novamente no sistema.");
      return;
    }

    if (!form.name.trim()) {
      alert("Digite o nome do cliente.");
      return;
    }

    const original = clients.find((item) => item.id === editingId);
    const canonicalCity = getCanonicalClientCity(form.city);

    if (!canonicalCity) {
      alert("Selecione uma das cinco cidades disponíveis.");
      return;
    }

    if (
      form.cpf.trim() &&
      form.cpf !== displayCpf(original?.cpf) &&
      !isValidCpf(form.cpf)
    ) {
      alert("CPF inválido. Confira os 11 números ou deixe o campo em branco.");
      return;
    }

    const composedPhone = composeClientPhone(form.phoneDdd, form.phone);
    const originalPhone = splitClientPhone(original?.phone);
    const phoneUnchanged = original && form.phoneDdd === originalPhone.phoneDdd && form.phone === originalPhone.phone;
    if (composedPhone === null && !phoneUnchanged) {
      alert("Confira o DDD e o telefone: informe 8 ou 9 dígitos, ou deixe o telefone em branco.");
      return;
    }

    if (!editingId) {
      if (!clientListAvailable || loadingClients || (photoMode && clientsFromCache)) { alert("Aguarde a sincronização dos clientes para conferir duplicados."); return; }
      const matches = findClientMatches(form, clients);
      if (matches.some(match => match.sameCpf)) { alert("Este CPF já está cadastrado. Abra a ficha existente."); return; }
      if (matches.length && duplicateDecision !== duplicateDecisionKey(form, matches)) {
        alert("Confira os clientes encontrados antes de salvar."); return;
      }
    }
    saveClientLock.current = true;
    try {
      setSaving(true);

      const clientData = {
        name:
          original?.name === form.name
            ? original.name
            : normalizePersonName(form.name),
        nickname:
          original?.nickname === form.nickname
            ? original.nickname
            : normalizePersonName(form.nickname),
        phone: composedPhone === null ? String(original?.phone ?? "") : composedPhone,
        cpf: form.cpf.trim(),
        city: canonicalCity,
        street: form.street.trim(),
        number: form.number.trim(),
        district: form.district.trim(),
        totalDebt: Number(form.totalDebt || 0),
        notes: form.notes.trim(),
        ...(editingId ? {} : { classification: "unclassified" }),
        updatedAt: serverTimestamp(),
      };

      if (editingId) {
        const clientReference = doc(
          db,
          "users",
          user.uid,
          "clients",
          editingId
        );

        await updateDoc(clientReference, clientData);

        alert("Cliente atualizado com sucesso!");
      } else {
        const clientsReference = collection(
          db,
          "users",
          user.uid,
          "clients"
        );

        const createdClient = await addDoc(clientsReference, {
          ...clientData,
          createdAt: serverTimestamp(),
        });
        // Garante que a próxima foto compare inclusive com o cadastro que acabou de ser salvo.
        setClients(current => current.some(client => client.id === createdClient.id) ? current : [...current, { id: createdClient.id, ...clientData }].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "pt-BR")));
        setDuplicateDecision("");

        if (photoMode) {
          setPhotoSaved(clientData.name);
          setForm(emptyForm);
          setPhotoPreview("");
          setPhotoWarnings([]);
          setPhotoError("");
        } else {
          alert("Cliente cadastrado e salvo na nuvem!");
        }
      }

      if (!photoMode || editingId) clearForm();
    } catch (error) {
      console.error("Erro ao salvar cliente:", error);
      alert(`Erro ao salvar cliente: ${error.message}`);
    } finally {
      saveClientLock.current = false;
      setSaving(false);
    }
  }

  function handleEdit(client) {
    resetPhoto();
    setEditingId(client.id);
    setShowForm(true);
    sections.select("form", { reset: true });

    setForm({
      name: client.name || "",
      nickname: client.nickname || "",
      ...splitClientPhone(client.phone),
      cpf: displayCpf(client.cpf),
      city: getCanonicalClientCity(client.city),
      street: client.street || "",
      number: client.number || "",
      district: client.district || "",
      totalDebt: String(client.totalDebt || ""),
      notes: client.notes || "",
    });

  }

  async function handleDelete(client) {
    const user = auth.currentUser;

    if (!user) {
      alert("Você precisa entrar novamente no sistema.");
      return;
    }

    if (salesByClient.has(client.id)) {
      alert(
        "Este cliente possui compras vinculadas. Não é possível excluí-lo sem preservar a associação das compras."
      );
      return;
    }

    const confirmed = window.confirm(
      `Deseja realmente excluir o cliente ${client.name}?`
    );

    if (!confirmed) {
      return;
    }

    try {
      const clientReference = doc(
        db,
        "users",
        user.uid,
        "clients",
        client.id
      );

      await deleteDoc(clientReference);

      if (editingId === client.id) {
        clearForm();
      }

      alert("Cliente excluído com sucesso!");
    } catch (error) {
      console.error("Erro ao excluir cliente:", error);
      alert(`Erro ao excluir cliente: ${error.message}`);
    }
  }

  function openWhatsApp(client) {
    const phone = String(client.phone || "").replace(/\D/g, "");

    if (!phone) {
      alert("Este cliente não possui telefone cadastrado.");
      return;
    }

    const brazilianPhone = phone.startsWith("55")
      ? phone
      : `55${phone}`;

    const message = encodeURIComponent(
      salesByClient.has(client.id)
        ? `Olá, ${client.nickname || client.name}! Tudo bem? Estou entrando em contato pela RC Confecções. Suas compras estão registradas separadamente; vou confirmar com você cada saldo em aberto.`
        : `Olá, ${client.nickname || client.name}! Tudo bem? Estou entrando em contato pela RC Confecções sobre seu saldo histórico de ${formatCurrency(
            client.totalDebt
          )}.`
    );

    window.open(
      `https://wa.me/${brazilianPhone}?text=${message}`,
      "_blank",
      "noopener,noreferrer"
    );
  }

  function formatCurrency(value) {
    return Number(value || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  }

  const statusLabels = {
    paid: "Em dia",
    open: "A receber",
    overdue: "Atrasado",
  };

  function initials(name) {
    return String(name || "?")
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");
  }

  const duplicateMatches = useMemo(() => showForm && !editingId && !photoReading ? findClientMatches(form, clients) : [], [showForm, editingId, photoReading, form, clients]);
  const currentDuplicateKey = duplicateDecisionKey(form, duplicateMatches);
  const duplicateCpf = duplicateMatches.some(match => match.sameCpf);
  const duplicateConfirmed = !duplicateCpf && duplicateDecision === currentDuplicateKey;
  const waitingForClientCheck = !editingId && (loadingClients || !clientListAvailable || (photoMode && clientsFromCache));
  const duplicateBlocked = !editingId && (duplicateCpf || (duplicateMatches.length > 0 && !duplicateConfirmed));

  const formFields = (
    <form onSubmit={handleSubmit} className="cl-form">
      <div className="cl-form-head">
        <h2>{editingId ? "Editar cliente" : "Novo cliente"}</h2>
        <button type="button" onClick={clearForm} className="cl-btn cl-btn-ghost">
          Cancelar
        </button>
      </div>

      {!editingId && !photoReading && waitingForClientCheck && (
        <p className="cl-duplicate-wait" role="status">
          {loadingClients || (photoMode && clientsFromCache) ? "Aguardando sincronização da lista para evitar cadastros repetidos…" : "Não foi possível conferir a lista de clientes. Verifique a conexão antes de cadastrar."}
        </p>
      )}
      {!editingId && !waitingForClientCheck && clientsFromCache && (
        <p className="cl-duplicate-wait" role="status">Conferência com a lista salva neste aparelho. Outros aparelhos podem ainda não ter sincronizado.</p>
      )}
      {duplicateMatches.length > 0 && (
        <section className="cl-duplicates" aria-label="Conferência de cadastro repetido" role="status">
          <div className="cl-duplicate-heading"><LuTriangleAlert aria-hidden="true" /><div>
            <h3>{duplicateCpf ? "CPF já cadastrado" : duplicateMatches.some(match => match.sameName) ? "Nome já cadastrado" : "Possível cliente já cadastrado"}</h3>
            <p>{duplicateCpf ? "Não é possível repetir o mesmo CPF. Abra o cadastro existente." : "Compare os dados. Se for a mesma pessoa, não precisa cadastrar novamente."}</p>
          </div></div>
          <div className="cl-duplicate-list">
          {duplicateMatches.map(({ client, reasons }) => (
            <article key={client.id} className="cl-duplicate-match">
              <div>
                <strong>{client.name || "Cliente sem nome"}</strong>
                <span>{[getClientCityDisplay(client.city), client.district, [client.street, client.number].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "Endereço não informado"}</span>
                {client.phone && <span>{displayPhone(client.phone)}</span>}
                <small>{reasons.join(" · ")}</small>
              </div>
              <button type="button" className="cl-btn cl-btn-soft" disabled={saving} onClick={() => handleEdit(client)}>Abrir ficha</button>
            </article>
          ))}
          </div>
          <div className="cl-duplicate-actions">
            <button type="button" className="cl-btn cl-btn-primary" disabled={saving} onClick={photoMode ? chooseClientPhoto : clearForm}>
              {photoMode ? "Já cadastrado — próxima foto" : "Já cadastrado — não repetir"}
            </button>
            {!duplicateCpf && (
              <button type="button" className="cl-btn cl-btn-ghost" disabled={saving || duplicateConfirmed || waitingForClientCheck} onClick={() => setDuplicateDecision(currentDuplicateKey)}>
                {duplicateConfirmed ? "Outra pessoa confirmada ✓" : "É outra pessoa"}
              </button>
            )}
          </div>
        </section>
      )}
      {photoMode && !editingId && !photoReading && !waitingForClientCheck && form.name.trim() && duplicateMatches.length === 0 && (
        <p className="cl-photo-success" role="status">✓ Nenhum cadastro semelhante encontrado. Confira os dados e salve.</p>
      )}
      {photoMode && (
        <div className="cl-photo-box">
          {photoSaved && <p role="status" className="cl-photo-success">✓ {photoSaved} cadastrado e salvo na nuvem.</p>}
          {photoPreview && <img src={photoPreview} alt="Foto da ficha para conferência" className="cl-photo-preview" />}
          {photoReading ? <p role="status">Lendo a ficha… aguarde.</p> : <>
            {!photoSaved && !photoError && !duplicateMatches.length && <p>Confira os dados da ficha e toque em Salvar cliente.</p>}
            {photoWarnings.length > 0 && <p className="cl-photo-warning" role="status">{photoWarnings.join(" ")}</p>}
            {photoError && <p className="cl-photo-warning" role="alert">{photoError}</p>}
            <button type="button" className="cl-btn cl-btn-soft" onClick={chooseClientPhoto} disabled={saving}><LuCamera aria-hidden="true" /> {photoSaved ? "Fotografar próximo cliente" : "Tirar outra foto"}</button>
          </>}
        </div>
      )}
      <fieldset className="cl-photo-fieldset" disabled={photoReading}>
      <div className="cl-form-grid">
        <label className="cl-wide">
          Nome completo
          <input
            type="text"
            name="name"
            value={form.name}
            onChange={handleChange}
            placeholder="Digite o nome do cliente"
            lang="pt-BR"
            spellCheck="true"
            autoCorrect="on"
            required
            disabled={saving}
          />
        </label>

        <label>
          Conhecido como
          <input
            type="text"
            name="nickname"
            value={form.nickname}
            onChange={handleChange}
            placeholder="Apelido ou nome conhecido"
            lang="pt-BR"
            spellCheck="true"
            autoCorrect="on"
            disabled={saving}
          />
        </label>

        <div className="cl-phone-fields cl-wide">
          <label>
            DDD
            <input
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              maxLength={3}
              name="phoneDdd"
              value={form.phoneDdd}
              onChange={handleChange}
              onBlur={() => setForm(current => ({ ...current, phoneDdd: formatClientDdd(current.phoneDdd) }))}
              placeholder="094"
              disabled={saving}
            />
          </label>
          <label>
            Telefone
            <input
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              name="phone"
              value={form.phone}
              onChange={handleChange}
              onPaste={event => {
                const pasted = event.clipboardData.getData("text");
                if (pasted.replace(/\D/g, "").length >= 10) {
                  const parts = splitClientPhone(pasted, form.phoneDdd);
                  if (composeClientPhone(parts.phoneDdd, parts.phone) !== null) {
                    event.preventDefault();
                    setForm(current => ({ ...current, ...parts }));
                  }
                }
              }}
              placeholder="00000-0000"
              disabled={saving}
            />
          </label>
        </div>

        <label>
          CPF
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            name="cpf"
            value={form.cpf}
            onChange={handleChange}
            placeholder="000.000.000-00"
            disabled={saving}
          />
        </label>

        <label>
          Cidade
          <select
            name="city"
            value={form.city}
            onChange={handleChange}
            required
            disabled={saving}
          >
            <option value="" disabled>
              Selecione a cidade
            </option>
            {cities.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </select>
        </label>

        <label className="cl-wide">
          Rua
          <input
            type="text"
            name="street"
            value={form.street}
            onChange={handleChange}
            placeholder="Digite a rua"
            disabled={saving}
          />
        </label>

        <label>
          Número
          <input
            type="text"
            name="number"
            value={form.number}
            onChange={handleChange}
            placeholder="Número"
            disabled={saving}
          />
        </label>

        <label>
          Bairro
          <input
            type="text"
            name="district"
            value={form.district}
            onChange={handleChange}
            placeholder="Bairro"
            disabled={saving}
          />
        </label>

        <label className="cl-wide">
          Saldo legado/agregado (não conciliado)
          <input
            type="number"
            name="totalDebt"
            value={form.totalDebt}
            onChange={handleChange}
            placeholder="0,00"
            min="0"
            step="0.01"
            disabled={
              saving || Boolean(editingId && salesByClient.has(editingId))
            }
          />
          <small>
            Saldo histórico preservado. Compras novas e seus recebimentos são
            controlados individualmente.
            {editingId && salesByClient.has(editingId)
              ? " Não alterável enquanto houver compras registradas."
              : ""}
          </small>
        </label>

        <label className="cl-wide">
          Observações
          <textarea
            name="notes"
            value={form.notes}
            onChange={handleChange}
            placeholder="Ex.: prefere receber no fim do mês..."
            rows={3}
            disabled={saving}
          />
        </label>
      </div>

      </fieldset>
      <button
        type="submit"
        disabled={saving || photoReading || isFirestoreReadOnly() || waitingForClientCheck || duplicateBlocked}
        className="cl-btn cl-btn-primary cl-submit"
      >
        {saving
          ? "Salvando..."
          : editingId
            ? "Salvar alterações"
            : photoMode ? "Salvar cliente" : "Cadastrar cliente"}
      </button>
    </form>
  );

  return (
    <div className="cl">
      <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden onChange={handleClientPhoto} aria-label="Fotografar ficha de cliente" />
      <PageHeader
        icon={LuUsers}
        title="Clientes"
        description="Cadastre, pesquise e acompanhe seus clientes e saldos."
      >
        <button
          type="button"
          className="cl-btn cl-btn-primary cl-new"
          onClick={openNewClientForm}
        >
          <LuPlus aria-hidden="true" /> Novo cliente
        </button>
        <button type="button" className="cl-btn cl-btn-gold cl-new" disabled={saving || photoReading || isFirestoreReadOnly()} onClick={chooseClientPhoto} title={isFirestoreReadOnly() ? "Leitura disponível na versão de produção" : "Fotografe uma ficha; a IA preenche os dados para você conferir"}>
          <LuCamera aria-hidden="true" /> Cliente por foto
        </button>
      </PageHeader>

      <PageSectionNav navigation={sections} label="Clientes" items={[
        { id: "list", label: "Lista de clientes" },
        { id: "prego", label: "Clientes Prego" },
        { id: "visits", label: "Visitas por cidade e viagem" },
        { id: "balances", label: "Conferência de saldos" },
      ]} onSelect={(id) => {
        if ((id === "list" && clientViewMode !== "all") ||
            (id === "prego" && clientViewMode !== "prego")) {
          setPregoError("");
          setClientViewMode(id === "prego" ? "prego" : "all");
          setClassificationFilter(id === "prego" ? "prego" : "all");
        }
        sections.select(id);
      }} />
      <div className="page-section-panel" hidden={!["list", "prego"].includes(sections.active)}>
      {clientViewMode === "prego" && (
        <section className="cl-panel cl-prego-panel">
          <div>
            <h2>Clientes Prego</h2>
            <p>
              Lista automática das clientes cuja classificação atual é Prego.
              Altere a classificação diretamente na ficha da cliente.
            </p>
          </div>
          <strong>{pregoClassificationCount} cliente(s) na lista</strong>
          {pregoError && <p className="cl-record-error" role="alert">{pregoError}</p>}
          {isFirestoreReadOnly() && (
            <p className="cl-record-pending" role="status">
              A prévia está em modo somente leitura; classificações não podem ser salvas nela.
            </p>
          )}
        </section>
      )}

      <div className="cl-kpis">
        <article className="cl-kpi cl-kpi-navy">
          <span className="cl-kpi-icon"><LuUsers aria-hidden="true" /></span>
          <span className="cl-kpi-label">Total de clientes</span>
          <strong>{clients.length}</strong>
        </article>

        <article className="cl-kpi cl-kpi-gold">
          <span className="cl-kpi-icon"><LuWallet aria-hidden="true" /></span>
          <span className="cl-kpi-label">Total a receber</span>
          <strong><FinancialValue>{formatCurrency(receivables.totalPending)}</FinancialValue></strong>
          <small>Mesmo cálculo do Dashboard, sem somar a mesma dívida duas vezes.</small>
        </article>

        <article className="cl-kpi cl-kpi-red">
          <span className="cl-kpi-icon"><LuTriangleAlert aria-hidden="true" /></span>
          <span className="cl-kpi-label">Clientes atrasados</span>
          <strong>{overdueClientsCount}</strong>
          <small>Somente compras com vencimento informado e já vencido.</small>
        </article>
      </div>
      </div>
      <div className="page-section-panel" hidden={sections.active !== "form"}>
        {showForm && <section className="cl-panel">{formFields}</section>}
      </div>
      <div className="page-section-panel" hidden={!["list", "prego"].includes(sections.active)}>
      <section className="cl-panel">
        <div className="cl-search">
          <LuSearch aria-hidden="true" />
          <input
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="Nome, apelido, CPF, cidade ou telefone"
            aria-label="Pesquisar clientes"
          />
        </div>

        <div className="cl-filters">
          <label>
            Cidade
            <select
              aria-label="Filtrar clientes por cidade"
              value={cityFilter}
              onChange={(event) => setCityFilter(event.target.value)}
            >
              <option value="all">Todas as cidades</option>
              {cities.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          </label>

          <label>
            Situação financeira
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">Todas</option>
              <option value="open">A receber</option>
              <option value="overdue">Atrasado</option>
              <option value="paid">Em dia</option>
            </select>
          </label>

          <TripPeriodFilter scope={tripScope} label="Compras das clientes" />

          <label>
            Classificação
            <select
              value={classificationFilter}
              onChange={(event) => setClassificationFilter(event.target.value)}
              aria-label="Filtrar por classificação"
            >
              <option value="all">Todas as classificações</option>
              {CLIENT_CLASSIFICATIONS.map(({ id, label }) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>

          {hasActiveFilters && (
            <button type="button" className="cl-btn cl-btn-ghost" onClick={clearFilters}>
              Limpar filtros
            </button>
          )}
        </div>

        <p className="cl-count">
          {clientViewMode === "prego" ? `${pregoClassificationCount} cliente(s) Prego · ` : ""}
          {displayedRows.length} de {clients.length} cliente(s)
          {tripFilter !== "all" &&
            " — viagem pelo mês e ano da data da venda"}
        </p>
        {classificationError && (
          <p className="cl-record-error" role="alert">{classificationError}</p>
        )}

        {loadingClients ? (
          <div className="cl-empty"><strong>Carregando clientes...</strong></div>
        ) : displayedRows.length === 0 ? (
          <div className="cl-empty">
            <strong>Nenhum cliente encontrado</strong>
            <p>Cadastre um cliente ou altere a pesquisa e os filtros.</p>
          </div>
        ) : (
          <div className="cl-list">
            {displayedRows.map((row) => {
              const { client } = row;
              const allPurchases = salesByClient.get(client.id);
              const filteredPurchases = filterRecordsByTrip(allPurchases?.sales || [], tripFilter, tripScope.filterOptions);
              const purchases = allPurchases && {
                count: filteredPurchases.length,
                pending: filteredPurchases.reduce((sum, purchase) => sum + getSalePendingAmount(purchase), 0),
                sales: filteredPurchases,
              };
              const expanded = expandedId === client.id;
              const address = [client.street, client.number, client.district]
                .filter(Boolean)
                .join(", ");
              const clientVisitStatus = resolveClientTripVisitStatus({
                client,
                city: client.city,
                tripId: visitTripId,
                actionDate,
                visitRecords,
                sales,
                tripOptions: knownTrips,
              });
              const classification = resolveClientClassification(
                client,
                pregoClientIds
              );
              const classificationInfo = CLIENT_CLASSIFICATIONS.find(
                ({ id }) => id === classification
              );

              return (
                <article key={client.id} className={`cl-row cl-row-${row.status}`}>
                  <div className="cl-row-main">
                    <span className="cl-avatar" aria-hidden="true">
                      {initials(client.name)}
                    </span>

                    <div className="cl-identity">
                      <h3>{client.name}</h3>
                      {client.nickname && <p>“{client.nickname}”</p>}
                      <span
                        className={`cl-classification-chip cl-classification-${classification}`}
                      >
                        {classificationInfo?.label || "Não classificado"}
                      </span>
                    </div>

                    <div className="cl-contact">
                      <span><LuMapPin aria-hidden="true" /> {getClientCityDisplay(client.city) || "Cidade não informada"}</span>
                      <span><LuPhone aria-hidden="true" /> {displayPhone(client.phone) || "Telefone não informado"}</span>
                    </div>

                    <div className="cl-balance">
                      <span>Saldo</span>
                      <strong><FinancialValue>{formatCurrency(row.totalPending)}</FinancialValue></strong>
                    </div>

                    <span className={`cl-status cl-status-${row.status}`}>
                      {statusLabels[row.status]}
                    </span>
                  </div>

                  <div className="cl-actions">
                    <button
                      type="button"
                      className="cl-btn cl-btn-soft"
                      onClick={() => {
                        setClassificationError("");
                        setClassificationEditorId((current) =>
                          current === client.id ? null : client.id
                        );
                      }}
                      aria-expanded={classificationEditorId === client.id}
                      disabled={savingClientRecord}
                    >
                      Classificar cliente
                    </button>
                    <button
                      type="button"
                      className="cl-btn cl-btn-soft"
                      onClick={() => setExpandedId(expanded ? null : client.id)}
                      aria-expanded={expanded}
                    >
                      <LuChevronDown aria-hidden="true" className={expanded ? "cl-flip" : ""} />
                      {expanded ? "Ocultar detalhes" : "Ver detalhes"}
                    </button>
                    <button
                      type="button"
                      className="cl-btn cl-btn-soft"
                      onClick={() => setExpandedId(expanded ? null : client.id)}
                    >
                      <LuShoppingBag aria-hidden="true" /> Compras e Recibos
                    </button>
                    <button type="button" className="cl-btn cl-btn-soft" onClick={() => handleEdit(client)}>
                      <LuPencil aria-hidden="true" /> Editar
                    </button>
                    <button type="button" className="cl-btn cl-btn-soft" onClick={() => handleNewSale(client)}>
                      <LuShoppingBag aria-hidden="true" /> Nova venda
                    </button>
                    <button
                      type="button"
                      className="cl-btn cl-btn-gold"
                      onClick={() => handleQuickReceive(row)}
                      disabled={receivingClientId === client.id}
                      title={
                        purchases
                          ? "Abre o Financeiro para receber por compra"
                          : "Registrar recebimento do saldo legado"
                      }
                    >
                      <LuBanknote aria-hidden="true" />
                      {receivingClientId === client.id ? "Registrando..." : "Receber"}
                    </button>
                  </div>

                  {classificationEditorId === client.id && (
                    <div
                      className="cl-classification-options"
                      role="group"
                      aria-label={`Classificação de ${client.name}`}
                    >
                      {isFirestoreReadOnly() && (
                        <small role="status">
                          Prévia somente leitura: as opções podem ser consultadas,
                          mas não salvas.
                        </small>
                      )}
                      {CLIENT_CLASSIFICATIONS.map(({ id, label }) => (
                        <button
                          key={id}
                          type="button"
                          className={`cl-classification-option cl-classification-${id}${classification === id ? " is-selected" : ""}`}
                          aria-pressed={classification === id}
                          disabled={savingClientRecord || isFirestoreReadOnly()}
                          onClick={() => handleSaveClassification(client, id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}

                  {expanded && (
                    <div className="cl-details">
                      <dl>
                        <div><dt>CPF</dt><dd>{displayCpf(client.cpf) || "Não informado"}</dd></div>
                        <div><dt>Endereço</dt><dd>{address || "Não informado"}</dd></div>
                        <div>
                          <dt>Saldo histórico agregado</dt>
                          <dd><FinancialValue>{formatCurrency(client.totalDebt)}</FinancialValue></dd>
                        </div>
                        <div>
                          <dt>Compras{purchases ? ` (${purchases.count})` : ""}</dt>
                          <dd><FinancialValue>{formatCurrency(purchases?.pending || 0)}</FinancialValue> em aberto</dd>
                        </div>
                        {row.overdueCount > 0 && (
                          <div><dt>Vencidas</dt><dd>{row.overdueCount} compra(s)</dd></div>
                        )}
                        {row.undatedCount > 0 && (
                          <div>
                            <dt>Sem vencimento</dt>
                            <dd>{row.undatedCount} compra(s) — não classificadas como atrasadas</dd>
                          </div>
                        )}
                        {client.notes && (
                          <div className="cl-wide"><dt>Observações</dt><dd>{client.notes}</dd></div>
                        )}
                      </dl>

                      {purchases && (
                        <p className="cl-warning">
                          Para não misturar saldos, receba cada compra pela tela
                          Financeiro. O saldo histórico e as compras abertas podem
                          representar a mesma dívida e não são somados aqui.
                        </p>
                      )}

                      {purchases?.sales.length > 0 && (
                        <section className="cl-purchases" aria-label={`Compras de ${client.name}`}>
                          <h4>Compras e Recibos</h4>
                          {purchases.sales.map((purchase) => {
                            const received = Number(
                              purchase.amountPaid ??
                                purchase.received ??
                                purchase.valorRecebido ??
                                0
                            );
                            const pending = getSalePendingAmount(purchase);
                            const total = Number(
                              purchase.total ??
                                purchase.totalValue ??
                                purchase.amount ??
                                purchase.valorTotal ??
                                received + pending
                            );
                            const purchaseDate = getSaleDate(purchase);
                            const financeStatus =
                              pending <= 0 ? "Pago" : received > 0 ? "Parcial" : "Pendente";
                            const tripLabel = getTripOptionLabel(purchase, knownTrips);

                            return (
                              <article className="cl-purchase" key={purchase.id}>
                                <div>
                                  <strong>Compra #{purchase.id}</strong>
                                  <span>
                                    Data: {purchaseDate?.toLocaleDateString("pt-BR") || "Não informada"}
                                  </span>
                                  <span>Viagem: {tripLabel}</span>
                                  <span>Situação financeira: {financeStatus}</span>
                                </div>
                                <dl>
                                  <div><dt>Total</dt><dd><FinancialValue>{formatCurrency(total)}</FinancialValue></dd></div>
                                  <div><dt>Recebido</dt><dd><FinancialValue>{formatCurrency(received)}</FinancialValue></dd></div>
                                  <div><dt>Saldo</dt><dd><FinancialValue>{formatCurrency(pending)}</FinancialValue></dd></div>
                                </dl>
                                <SalePeopleSummary sale={purchase} />
                                <button
                                  type="button"
                                  className="cl-btn cl-btn-gold"
                                  onClick={() => setSelectedReceiptSale(prepareSaleReceipt({
                                    ...purchase,
                                    clientName: client.name,
                                  }))}
                                >
                                  Ver recibo
                                </button>
                              </article>
                            );
                          })}
                        </section>
                      )}
                      {(!purchases || purchases.sales.length === 0) && (
                        <p className="cl-empty-purchases">
                          Nenhuma compra vinculada ao ID desta cliente.
                        </p>
                      )}

                      <section aria-label={`Visita e brinde de ${client.name}`}>
                        <h4>Data da visita ou brinde</h4>
                        <p>Cidade: {getClientCityDisplay(client.city) || "Cadastre a cidade da cliente"}</p>
                        <div className="cl-visit-selectors">
                          <label>
                            Data da ação
                            <input type="date" value={actionDate} required
                              disabled={savingClientRecord}
                              onChange={(event) => setActionDate(event.target.value)} />
                          </label>
                          <TripSelector userId={userId} options={knownTrips} value={visitTripId} disabled={savingClientRecord}
                            label="Viagem da marcação"
                            onChange={(trip) => {
                              setVisitTripId(trip.id);
                              setVisitTripName(trip.name);
                            }} />
                        </div>
                        {tripLoadError ? (
                          <p className="cl-record-error" role="alert">{tripLoadError}</p>
                        ) : loadingTrips ? (
                          <p role="status">Carregando viagens e visitas...</p>
                        ) : isFirestoreReadOnly() ? (
                          <p role="status">Prévia somente leitura: gravações desabilitadas.</p>
                        ) : !actionDate || !client.city ? (
                          <p role="status">Informe uma data válida e a cidade cadastral da cliente.</p>
                        ) : null}
                        {visitError && <p className="cl-record-error" role="alert">{visitError}</p>}
                      <div className="cl-actions">
                        {clientVisitStatus === "bought" ? (
                          <span className="cl-visit-bought">Comprou nesta viagem</span>
                        ) : (
                          <button
                            type="button"
                            className="cl-btn cl-btn-soft"
                            onClick={() =>
                              handleVisitStatus(
                                client,
                                clientVisitStatus === "not_purchased"
                                  ? "unvisited"
                                  : "not_purchased"
                              )
                            }
                            disabled={
                              savingClientRecord ||
                              visitWritesBlocked ||
                              !client.city || !actionDate || !visitTripId
                            }
                          >
                            {clientVisitStatus === "not_purchased"
                              ? "Desfazer Não comprou"
                              : "Não comprou"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="cl-btn cl-btn-gold"
                          onClick={() => handleOpenGift(client)}
                          disabled={
                            savingClientRecord ||
                            clientRecordWritesBlocked ||
                            !client.city || !actionDate
                          }
                        >
                          Dar brinde
                        </button>
                        <button type="button" className="cl-btn cl-btn-soft" onClick={() => handleShowHistory(client)}>
                          <LuHistory aria-hidden="true" /> Histórico
                        </button>
                        <button type="button" className="cl-btn cl-btn-soft" onClick={() => openWhatsApp(client)}>
                          <LuMessageCircle aria-hidden="true" /> WhatsApp
                        </button>
                        <button type="button" className="cl-btn cl-btn-danger" onClick={() => handleDelete(client)}>
                          Excluir
                        </button>
                      </div>
                      <div className="cl-visit-history">
                        <h4>Histórico de visitas</h4>
                        {visitRecords.filter((record) => record.clientId === client.id).map((record) => (
                          <article key={record.id}>
                            {(record.history?.length ? record.history : [record]).map((entry, index) => (
                              <p key={index}>
                                {toDate(entry.actionDate || entry.changedAt || record.actionDate || record.updatedAt)?.toLocaleDateString("pt-BR") || "Data não informada"}
                                {" · "}{entry.status === "not_purchased" ? "Não comprou" : "Marcação desfeita"}
                                {" · "}{record.city}
                                {" · "}{getRecordTripId(record) ? getTripOptionLabel(record, knownTrips) : "Sem viagem definida"}
                              </p>
                            ))}
                          </article>
                        ))}
                      </div>
                      </section>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
      </div>
      <div className="page-section-panel" hidden={sections.active !== "visits"}>
      <section className="cl-panel cl-visits">
        <header>
          <div>
            <h2>Visitas por cidade e viagem</h2>
            <p>Consulte o histórico por cidade e ano. A viagem da marcação é escolhida separadamente.</p>
          </div>
        </header>
        {renderVisitScope()}

        {isFirestoreReadOnly() && (
          <p className="cl-record-pending" role="status">
            Esta prévia está em modo somente leitura e não permite marcações.
          </p>
        )}
        {tripLoadError && <p className="cl-record-error" role="alert">{tripLoadError}</p>}
        {visitError && <p className="cl-record-error" role="alert">{visitError}</p>}

        {!allVisitTrips && <div className="cl-visit-tabs" role="tablist" aria-label="Situação da visita">
          {[
            ["unvisited", "Falta visitar"],
            ["not_purchased", "Não comprou"],
            ["bought", "Comprou"],
          ].map(([status, label]) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={visitStatusFilter === status}
              className={visitStatusFilter === status ? "is-active" : ""}
              onClick={() => setVisitStatusFilter(status)}
            >
              {label} <span>{visitCounts[status]}</span>
            </button>
          ))}
        </div>}

        {!visitCity ? (
          <p className="cl-empty-purchases">
            Selecione uma cidade para consultar as visitas.
          </p>
        ) : allVisitTrips ? (
          <div className="cl-visit-list">
            <p>{visitHistory.length} cliente(s) · Todas as viagens de {visitQuery.year}</p>
            {visitHistory.map(({ client, periods }) => <article key={client.id} className="cl-visit-row">
              <div><strong>{client.name}</strong><span>{getClientCityDisplay(client.city)}</span><small>ID: {client.id}</small>
                {periods.map((period) => <span key={period.id}>
                  {period.name}: {period.status === "bought" ? "Comprou" : period.status === "not_purchased" ? "Não comprou" : "Falta visitar"}
                  {period.status === "bought" && period.wasMarked ? " · marcação anterior preservada" : ""}
                </span>)}
              </div>
              {renderVisitAction(client)}
            </article>)}
          </div>
        ) : visibleVisitRows.length === 0 ? (
          <p className="cl-empty-purchases">
            Nenhuma cliente nesta situação para a cidade e viagem selecionadas.
          </p>
        ) : (
          <div className="cl-visit-list">
            {visibleVisitRows.map(({ client }) => (
              <article key={client.id} className="cl-visit-row">
                <div>
                  <strong>{client.name}</strong>
                  <span>{getClientCityDisplay(client.city)}</span>
                  <small>ID: {client.id}</small>
                </div>
                {renderVisitAction(client)}
              </article>
            ))}
          </div>
        )}
      </section>
      </div>
      <div className="page-section-panel" hidden={sections.active !== "balances"}>
      <details className="cl-panel cl-check">
        <summary>
          <span>
            <strong>Conferência de saldos</strong>
            <small>
              {reconciliationCandidates.length} com possível sobreposição ·{" "}
              {legacyOnlyCount} somente saldo legado · {purchasesOnlyCount} somente compras
            </small>
          </span>
          <LuChevronDown aria-hidden="true" />
        </summary>

        <p className="cl-warning">
          Comparação somente para revisão. Não altera clientes, compras ou
          pagamentos. O saldo legado pode já incluir compras antigas; não some nem
          migre os valores sem confirmar os registros e recibos de origem.
        </p>

        <div className="cl-check-summary">
          <span>{reconciliationCandidates.length} cliente(s) com possível sobreposição</span>
          <span>{legacyOnlyCount} somente com saldo legado</span>
          <span>{purchasesOnlyCount} somente com compras</span>
        </div>

        {loadingClients ? (
          <p>Carregando saldos para comparação...</p>
        ) : reconciliationCandidates.length === 0 ? (
          <p>
            Nenhum cliente tem simultaneamente saldo legado e saldo pendente em
            compras nesta leitura.
          </p>
        ) : (
          <div className="cl-check-list">
            {reconciliationCandidates.map((entry) => (
              <div key={entry.clientId} className="cl-check-item">
                <strong>{entry.clientName}</strong>
                <span>Saldo legado: <FinancialValue>{formatCurrency(entry.legacyBalance)}</FinancialValue></span>
                <span>Compras abertas: <FinancialValue>{formatCurrency(entry.purchaseBalance)}</FinancialValue></span>
                <span>
                  Diferença matemática (não é valor para migração):{" "}
                  <FinancialValue>{formatCurrency(entry.difference)}</FinancialValue>
                </span>
                <small>
                  Conferir histórico de compras e recebimentos antes de qualquer
                  ajuste. Valores podem representar a mesma dívida.
                </small>
              </div>
            ))}
          </div>
        )}
      </details>
      </div>
      {selectedReceiptSale && (
        <ReceiptViewer
          sale={selectedReceiptSale}
          tripOptions={knownTrips}
          onClose={() => setSelectedReceiptSale(null)}
        />
      )}
      {giftClient && createPortal(
        <div className="cl-record-overlay">
          <section className="cl-gift-dialog" role="dialog" aria-modal="true" aria-label="Dar brinde">
            <header>
              <div>
                <h2>Dar brinde</h2>
                <p>{giftClient.name} · {giftTrip.name || "Sem viagem vinculada"} · {getClientCityDisplay(giftTrip.city)}</p>
              </div>
              <button type="button" className="cl-btn cl-btn-soft" disabled={savingClientRecord} onClick={() => setGiftClient(null)}>
                Fechar
              </button>
            </header>

            {clientRecordWritesBlocked && (
              <p className="cl-record-pending" role="status">
                Esta prévia está em modo somente leitura e não permite brindes.
              </p>
            )}
            {giftError && <p className="cl-record-error" role="alert">{giftError}</p>}

            {hasGiftForTrip(selectedClientGifts, giftTrip.name, giftTrip.city, giftTrip.id, knownTrips) && (
              <p className="cl-gift-warning" role="status">
                Esta cliente já recebeu brinde nesta viagem. Outra entrega exige confirmação.
              </p>
            )}

            <form onSubmit={handleGiftSubmit} className="cl-gift-form">
              <label>
                Data da entrega
                <input type="date" value={giftTrip.actionDate} required
                  disabled={savingClientRecord}
                  onChange={(event) => {
                    if (giftOperationId.current) {
                      setGiftError("Confira o histórico e conclua a tentativa anterior antes de alterar a data.");
                      return;
                    }
                    setGiftTrip((current) => ({ ...current, actionDate: event.target.value }));
                  }} />
              </label>
              <label>
                Produto cadastrado no estoque
                <select
                  value={giftProductId}
                  disabled={savingClientRecord || !giftDataReady.products}
                  onChange={(event) => setGiftProductId(event.target.value)}
                  required
                >
                  <option value="">Selecione um produto disponível</option>
                  {giftProducts
                    .filter((product) => Number(product.quantity || 0) > 0)
                    .map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name || "Produto"} · estoque {product.quantity}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Quantidade
                <input
                  type="number"
                  min="1"
                  step="1"
                  max={giftProducts.find((product) => product.id === giftProductId)?.quantity || 1}
                  value={giftQuantity}
                  disabled={savingClientRecord}
                  onChange={(event) => setGiftQuantity(event.target.value)}
                  required
                />
              </label>
              {giftProducts
                .filter((product) => product.id === giftProductId)
                .map((product) => {
                  const quantity = Number(giftQuantity);
                  const canEstimateCost =
                    Number.isFinite(Number(product.costPrice)) &&
                    Number(product.costPrice) >= 0 &&
                    Number.isInteger(quantity) &&
                    quantity > 0;
                  const estimatedCost = canEstimateCost
                    ? formatCurrency(
                        calculateGiftCost(product.costPrice, quantity)
                      )
                    : "Informe uma quantidade válida";
                  return (
                    <p key={product.id} className="cl-gift-cost">
                      Custo estimado separado:{" "}
                      <FinancialValue>{estimatedCost}</FinancialValue>
                    </p>
                  );
                })}
              <button
                type="submit"
                className="cl-btn cl-btn-primary"
                disabled={
                  savingClientRecord ||
                  clientRecordWritesBlocked ||
                  !giftDataReady.products || !giftDataReady.gifts ||
                  !giftProductId
                }
              >
                {savingClientRecord ? "Registrando..." : "Confirmar entrega"}
              </button>
            </form>

            <div className="cl-gift-history">
              <h3>Histórico de brindes</h3>
              <p>Para corrigir um lançamento, cancele e devolva ao estoque; depois registre a entrega correta. O histórico é preservado.</p>
              {!giftDataReady.gifts && <p role="status">Carregando histórico...</p>}
              {selectedClientGifts.length === 0 ? (
                <p>Nenhum brinde registrado para esta cliente.</p>
              ) : (
                selectedClientGifts.map((gift) => (
                  <article key={gift.id}>
                    <div>
                      <strong>{gift.productName || "Produto"}</strong>
                      <span>
                        {gift.quantity} unidade(s) · {getRecordTripId(gift) ? getTripOptionLabel(gift, knownTrips) : "Sem viagem definida"} · {gift.tripCity}
                      </span>
                      <span>
                        Data: {toDate(gift.actionDate || gift.giftDate)?.toLocaleDateString("pt-BR") || "Não informada"}
                      </span>
                      <span>
                        Custo registrado:{" "}
                        <FinancialValue>{formatCurrency(gift.totalCost)}</FinancialValue>
                      </span>
                      <span>{gift.status === "cancelled" ? "Cancelado" : "Entregue"}</span>
                    </div>
                    {gift.status === "active" && (
                      <button
                        type="button"
                        className="cl-btn cl-btn-danger"
                        onClick={() => handleCancelGift(gift)}
                        disabled={savingClientRecord || clientRecordWritesBlocked}
                      >
                        Cancelar e devolver ao estoque
                      </button>
                    )}
                  </article>
                ))
              )}
            </div>
          </section>
        </div>,
        document.body
      )}
    </div>
  );
}
