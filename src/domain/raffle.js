import { CLIENT_CITIES, getClientCityKey } from "./clientCities.js";

export const RAFFLE_PRIZE = 500;
export const RAFFLE_CITIES = CLIENT_CITIES.map((label) => ({
  label,
  key: getClientCityKey(label).replace(/ /g, "-"),
}));
export const raffleEnabled = import.meta.env?.MODE === "production" || (import.meta.env?.MODE !== "readonly" && import.meta.env?.VITE_RC_RAFFLE_ENABLED === "true");

export function raffleCity(value) {
  const key = getClientCityKey(value).replace(/ /g, "-");
  return RAFFLE_CITIES.find((city) => city.key === key);
}

export function raffleTicketForSale(entry, campaign) {
  const city = raffleCity(entry.sale.tripCity);
  const start = campaign?.startedAt?.toMillis?.() ?? new Date(campaign?.startedAt || 0).getTime();
  const created = new Date(entry.createdAt).getTime();
  if (!city || campaign?.status !== "open" || !Number.isFinite(created) || !Number.isFinite(start) || !campaign?.startedAt || created < start) return null;
  const number = campaign.nextNumber;
  if (!Number.isSafeInteger(number) || number < 1 || number > 999999) throw new Error("Numeração do sorteio inválida ou esgotada.");
  return { raffleCityKey: city.key, raffleCity: city.label, raffleNumber: number };
}

export function formatRaffleNumber(number) {
  return Number.isSafeInteger(number) && number > 0 ? String(number).padStart(6, "0") : "";
}

export function raffleCandidates(sales, cityKey) {
  return sales.filter((sale) => sale.raffleCityKey === cityKey && formatRaffleNumber(sale.raffleNumber))
    .sort((a, b) => a.raffleNumber - b.raffleNumber);
}

// Rejection sampling to avoid modulo bias.
export function chooseRaffleWinner(sales, random = globalThis.crypto) {
  if (!sales.length) throw new Error("Nenhuma venda elegível.");
  if (sales.length > 0x100000000) throw new Error("Lista de participantes muito grande.");
  const value = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / sales.length) * sales.length;
  do { random.getRandomValues(value); } while (value[0] >= limit);
  return sales[value[0] % sales.length];
}
