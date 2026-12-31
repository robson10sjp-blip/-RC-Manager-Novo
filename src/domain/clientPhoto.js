import { getCanonicalClientCity, getClientCityKey, normalizeSearchText } from "./clientCities.js";
import { displayCpf, displayPhone, normalizePersonName } from "./clientFields.js";
const str = (value) => typeof value === "string" ? value.trim() : "";
const digits = (value) => str(value).replace(/\D/g, "");
export function photoFieldsToForm(fields = {}) {
  const city = getCanonicalClientCity(fields.city);
  const phone = str(fields.phone);
  const cpf = str(fields.cpf);
  const notes = [str(fields.notes), str(fields.identity) && "Identidade: " + str(fields.identity), str(fields.seller) && "Vendedor: " + str(fields.seller)].filter(Boolean).join("\n");
  const warnings = [];
  if (!str(fields.name)) warnings.push("Nome não identificado.");
  if (!city) warnings.push(str(fields.city) ? "Confira a cidade lida: " + str(fields.city) : "Selecione a cidade.");
  if (phone && digits(phone).length < 10) warnings.push("Telefone sem DDD. Complete ou deixe em branco.");
  if (cpf && digits(cpf).length !== 11) warnings.push("Confira o CPF.");
  return { form: { name: normalizePersonName(fields.name), nickname: normalizePersonName(fields.nickname), city, street: str(fields.street), number: str(fields.number), district: str(fields.district), phone: displayPhone(phone), cpf: displayCpf(cpf), notes, totalDebt: "" }, warnings };
}
export function findPhotoDuplicates(form, clients) {
  const cpf = digits(form.cpf), phone = digits(form.phone), name = normalizeSearchText(form.name), city = getClientCityKey(form.city);
  return clients.filter(client => (cpf.length === 11 && digits(client.cpf) === cpf) || (phone.length >= 10 && digits(client.phone) === phone) || (name && city && normalizeSearchText(client.name) === name && getClientCityKey(client.city) === city));
}
