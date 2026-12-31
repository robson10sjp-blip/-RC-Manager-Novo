import { getCanonicalClientCity, getClientCityKey, normalizeSearchText } from "./clientCities.js";
import { displayCpf, normalizePersonName, splitClientPhone, composeClientPhone, phoneFromClientForm } from "./clientFields.js";
const str = (value) => typeof value === "string" ? value.trim() : "";
const digits = (value) => String(value ?? "").replace(/\D/g, "");
export function photoFieldsToForm(fields = {}) {
  const city = getCanonicalClientCity(fields.city);
  const phone = str(fields.phone);
  const phoneParts = splitClientPhone(phone);
  const cpf = str(fields.cpf);
  const notes = [str(fields.notes), str(fields.identity) && "Identidade: " + str(fields.identity), str(fields.seller) && "Vendedor: " + str(fields.seller)].filter(Boolean).join("\n");
  const warnings = [];
  if (!str(fields.name)) warnings.push("Nome não identificado.");
  if (!city) warnings.push(str(fields.city) ? "Confira a cidade lida: " + str(fields.city) : "Selecione a cidade.");
  if (composeClientPhone(phoneParts.phoneDdd, phoneParts.phone) === null) warnings.push("Confira o telefone lido ou deixe em branco.");
  if (cpf && digits(cpf).length !== 11) warnings.push("Confira o CPF.");
  return { form: { name: normalizePersonName(fields.name), nickname: normalizePersonName(fields.nickname), city, street: str(fields.street), number: str(fields.number), district: str(fields.district), ...phoneParts, cpf: displayCpf(cpf), notes, totalDebt: "" }, warnings };
}
// Compara o cadastro já carregado do Firebase, sem enviar sua lista à IA.
function phoneDigits(value) {
  let number = digits(value);
  if ((number.length === 12 || number.length === 13) && number.startsWith("55")) number = number.slice(2);
  if ((number.length === 11 || number.length === 12) && number.startsWith("0")) number = number.slice(1);
  return number;
}
function almostSameName(first, second) {
  if (Math.min(first.length, second.length) < 11 || !first.includes(" ") || !second.includes(" ") || Math.abs(first.length - second.length) > 1) return false;
  // Uma troca, inserção ou exclusão: suficiente para um erro comum na leitura da ficha.
  if (first.length === second.length) {
    let differences = 0;
    for (let index = 0; index < first.length; index++) if (first[index] !== second[index] && ++differences > 1) return false;
    return differences === 1;
  }
  const [shorter, longer] = first.length < second.length ? [first, second] : [second, first];
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index += 1;
  return shorter.slice(index) === longer.slice(index + 1);
}
export function findClientMatches(form, clients) {
  const cpf = digits(form.cpf), phone = phoneDigits(phoneFromClientForm(form)), name = normalizeSearchText(form.name), city = getClientCityKey(form.city);
  return clients.map(client => {
    const oldCpf = digits(client.cpf), oldPhone = phoneDigits(client.phone), oldName = normalizeSearchText(client.name);
    const sameCity = Boolean(city) && city === getClientCityKey(client.city);
    const sameCpf = cpf.length === 11 && oldCpf === cpf;
    const samePhone = phone.length >= 10 && oldPhone === phone;
    const partialPhone = !samePhone && Math.min(phone.length, oldPhone.length) >= 8 && Math.min(phone.length, oldPhone.length) <= 9 &&
      Math.max(phone.length, oldPhone.length) <= 11 && (phone.endsWith(oldPhone) || oldPhone.endsWith(phone));
    const sameName = Boolean(name) && name === oldName;
    const similarName = !sameName && sameCity && almostSameName(name, oldName);
    const reasons = [
      sameCpf && "CPF idêntico",
      samePhone && "Telefone idêntico",
      partialPhone && "Telefone coincide sem DDD",
      sameName && (sameCity ? "Mesmo nome e cidade" : "Mesmo nome"),
      similarName && "Nome muito parecido na mesma cidade",
    ].filter(Boolean);
    const score = (sameCpf ? 100 : 0) + (samePhone ? 65 : 0) + (partialPhone ? 30 : 0) +
      (sameName ? (sameCity ? 55 : 40) : 0) + (similarName ? 15 : 0);
    return { client, reasons, score, sameCpf, sameName };
  }).filter(match => match.score > 0).sort((a, b) => b.score - a.score || String(a.client.name).localeCompare(String(b.client.name), "pt-BR"));
}
export function findPhotoDuplicates(form, clients) {
  return findClientMatches(form, clients).map(match => match.client);
}
export function duplicateDecisionKey(form, matches) {
  return JSON.stringify([normalizeSearchText(form.name), getClientCityKey(form.city), phoneDigits(phoneFromClientForm(form)), digits(form.cpf), matches.map(match => [match.client.id, match.reasons])]);
}
