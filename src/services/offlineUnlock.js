const STORAGE_PREFIX = "rc-manager-offline-unlock-v1:";
const DEVICE_KEY = "rc-manager-device-v1";
const ITERATIONS = 600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function createDeviceId(cryptoProvider) {
  const bytes = cryptoProvider.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getDeviceId(storage, cryptoProvider) {
  let deviceId = storage.getItem(DEVICE_KEY);
  if (!deviceId) {
    deviceId = createDeviceId(cryptoProvider);
    storage.setItem(DEVICE_KEY, deviceId);
  }
  return deviceId;
}

function getRecordKey(uid) {
  return `${STORAGE_PREFIX}${uid}`;
}

function getAdditionalData(uid, deviceId) {
  return encoder.encode(`${STORAGE_PREFIX}${uid}:${deviceId}`);
}

async function deriveKey(password, salt, cryptoProvider) {
  const material = await cryptoProvider.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return cryptoProvider.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function configureOfflineUnlock(
  user,
  password,
  { storage = globalThis.localStorage, cryptoProvider = globalThis.crypto } = {}
) {
  if (!user?.uid || !user.email || !password) {
    throw new Error("Não foi possível vincular o desbloqueio offline à conta.");
  }
  if (!storage || !cryptoProvider?.subtle) {
    throw new Error("Este aparelho não oferece armazenamento criptográfico para acesso offline.");
  }

  const deviceId = getDeviceId(storage, cryptoProvider);
  const salt = cryptoProvider.getRandomValues(new Uint8Array(16));
  const iv = cryptoProvider.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, cryptoProvider);
  const plaintext = encoder.encode(JSON.stringify({
    version: 1,
    uid: user.uid,
    email: user.email.toLowerCase(),
    deviceId,
  }));
  const ciphertext = await cryptoProvider.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: getAdditionalData(user.uid, deviceId) },
    key,
    plaintext
  );

  storage.setItem(getRecordKey(user.uid), JSON.stringify({
    version: 1,
    uid: user.uid,
    email: user.email.toLowerCase(),
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  }));
}

export function getOfflineUnlockRecord(
  uid,
  { storage = globalThis.localStorage } = {}
) {
  if (!uid || !storage) return null;
  const saved = storage.getItem(getRecordKey(uid));
  if (!saved) return null;

  const record = JSON.parse(saved);
  if (
    record?.version !== 1 ||
    record.uid !== uid ||
    typeof record.email !== "string" ||
    typeof record.salt !== "string" ||
    typeof record.iv !== "string" ||
    typeof record.ciphertext !== "string"
  ) {
    throw new Error("A configuração de acesso offline está inválida. Entre com internet para configurá-la novamente.");
  }
  return record;
}

export async function verifyOfflinePassword(
  user,
  password,
  record,
  { storage = globalThis.localStorage, cryptoProvider = globalThis.crypto } = {}
) {
  if (!user?.uid || !password || !record || !storage || !cryptoProvider?.subtle) {
    return false;
  }

  try {
    const deviceId = storage.getItem(DEVICE_KEY);
    if (!deviceId || record.uid !== user.uid || record.email !== user.email?.toLowerCase()) {
      return false;
    }

    const key = await deriveKey(password, fromBase64(record.salt), cryptoProvider);
    const plaintext = await cryptoProvider.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromBase64(record.iv),
        additionalData: getAdditionalData(user.uid, deviceId),
      },
      key,
      fromBase64(record.ciphertext)
    );
    const challenge = JSON.parse(decoder.decode(plaintext));
    return challenge.version === 1
      && challenge.uid === user.uid
      && challenge.email === user.email?.toLowerCase()
      && challenge.deviceId === deviceId;
  } catch {
    return false;
  }
}
