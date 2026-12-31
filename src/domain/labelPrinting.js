// RC Confecções — 50 × 40 mm (203 dpi / 8 dots per mm), CPCL.
export const LABEL = Object.freeze({ width: 400, height: 320, maxBatch: 100 });
export const SERVICE = "000018f0-0000-1000-8000-00805f9b34fb";
export const CHARACTERISTIC = "00002af1-0000-1000-8000-00805f9b34fb";

export function cleanText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
}
function limit(value, max) {
  const text = cleanText(value);
  return text.length > max ? text.slice(0, max - 3).trimEnd() + "..." : text;
}
function splitName(value) {
  const words = cleanText(value).split(" ");
  const first = [];
  while (words.length && [...first, words[0]].join(" ").length <= 30) first.push(words.shift());
  if (!first.length) return [limit(value, 30), ""];
  return [first.join(" "), limit(words.join(" "), 30)];
}
export function normalizeLabel(data) {
  const name = String(data.name ?? "").trim();
  const code = String(data.code ?? "").trim();
  const salePrice = Number(data.salePrice);
  if (!name || !cleanText(name)) throw new Error("Informe o nome do produto.");
  if (!/^[\x21-\x7e]{1,36}$/.test(code) || code.includes(",")) {
    throw new Error("O código do QR precisa ter de 1 a 36 caracteres ASCII, sem espaços ou vírgulas.");
  }
  if (String(data.salePrice ?? "").trim() === "" || !Number.isFinite(salePrice) || salePrice < 0 || salePrice > 99999.99)
    throw new Error("Informe um preço de venda válido, até R$ 99.999,99.");
  return { name, code, salePrice, size: String(data.size ?? "").trim(), color: String(data.color ?? "").trim() };
}
export function labelText(data) {
  const item = normalizeLabel(data);
  return {
    ...item, nameLines: splitName(item.name),
    price: "R$ " + item.salePrice.toFixed(2).replace(".", ","),
    sizeLine: "TAM: " + limit(item.size || "-", 15),
    colorLine: "COR: " + limit(item.color || "-", 18)
  };
}
export function buildCPCL(data) {
  const item = labelText(data);
  // The QR contains the existing product code, not a URL or customer data.
  return [
    "! 0 200 200 320 1", "PAGE-WIDTH 400",
    "SETBOLD 1", "SETMAG 2 2", "TEXT 0 0 16 12 RC CONFECCOES", "SETMAG 1 1", "SETBOLD 0",
    "LINE 16 55 384 55 2", "SETBOLD 1", "SETMAG 1 2",
    "TEXT 0 0 16 66 " + item.nameLines[0],
    ...(item.nameLines[1] ? ["TEXT 0 0 16 98 " + item.nameLines[1]] : []),
    "SETMAG 1 1", "SETBOLD 0", "LINE 16 138 384 138 2",
    "SETBOLD 1", "SETMAG 2 2", "TEXT 0 0 16 155 " + item.price,
    "SETMAG 1 1", "SETBOLD 0",
    "TEXT 0 0 16 205 " + item.sizeLine, "TEXT 0 0 16 236 " + item.colorLine,
    "B QR 263 158 M 2 U 3", "MA," + item.code, "ENDQR",
    "TEXT 0 0 16 285 " + item.code,
    "FORM", "PRINT", ""
  ].join("\r\n");
}
export function validateQuantity(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > LABEL.maxBatch)
    throw new Error("Informe de 1 a 100 etiquetas.");
  return count;
}
export function createPrinter(bluetooth = globalThis.navigator?.bluetooth, delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))) {
  let device, channel, busy = false;
  const connected = () => Boolean(device?.gatt?.connected && channel);
  return {
    connected,
    name: () => device?.name || "",
    async connect() {
      if (busy) throw new Error("Aguarde o envio atual.");
      if (!bluetooth) throw new Error("Bluetooth indisponível. No iPhone, abra no Bluefy; no Android, use Chrome.");
      if (connected()) return device.name;
      if (!device) device = await bluetooth.requestDevice({ filters: [{ namePrefix: "PT-" }, { namePrefix: "PT" }, { namePrefix: "XD" }, { services: [SERVICE] }], optionalServices: [SERVICE] });
      try {
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService(SERVICE);
        channel = await service.getCharacteristic(CHARACTERISTIC);
        return device.name;
      } catch (error) {
        device?.gatt?.disconnect();
        device = undefined;
        channel = undefined;
        throw error;
      }
    },
    disconnect() {
      if (busy) throw new Error("Aguarde o envio atual.");
      device?.gatt?.disconnect();
      device = undefined; channel = undefined;
    },
    async print(data, quantity, onProgress = () => {}) {
      if (busy) throw new Error("Já existe uma impressão em andamento.");
      if (!connected()) throw new Error("Conecte a impressora antes de imprimir.");
      const count = validateQuantity(quantity);
      const bytes = new TextEncoder().encode(buildCPCL(data));
      busy = true;
      let sent = 0;
      try {
        for (let copy = 0; copy < count; copy++) {
          for (let offset = 0; offset < bytes.length; offset += 20) {
            if (!connected()) throw new Error("Impressora desconectada.");
            const chunk = bytes.slice(offset, offset + 20);
            if (channel.properties?.writeWithoutResponse && channel.writeValueWithoutResponse) {
              await channel.writeValueWithoutResponse(chunk);
            } else if (channel.writeValueWithResponse && channel.properties?.write) {
              await channel.writeValueWithResponse(chunk);
            } else {
              await channel.writeValue(chunk);
            }
            await delay(18);
          }
          sent++;
          onProgress(sent, count);
          await delay(350);
        }
        return sent;
      } catch (error) {
        throw new Error(`${sent} de ${count} etiquetas enviadas; a próxima pode ter saído parcialmente. Confira o papel antes de reenviar. ${error.message}`);
      } finally { busy = false; }
    }
  };
}
