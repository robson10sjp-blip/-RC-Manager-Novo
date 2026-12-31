import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import {
  configureOfflineUnlock,
  getOfflineUnlockRecord,
  verifyOfflinePassword,
} from "./offlineUnlock.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

test("offline unlock validates the online password without storing it and is account/device bound", async () => {
  const storage = memoryStorage();
  const user = { uid: "account-1", email: "owner@example.test" };
  await configureOfflineUnlock(user, "online-password", { storage, cryptoProvider: webcrypto });

  const record = getOfflineUnlockRecord(user.uid, { storage });
  assert.equal(JSON.stringify(record).includes("online-password"), false);
  assert.equal(await verifyOfflinePassword(user, "wrong-password", record, { storage, cryptoProvider: webcrypto }), false);
  assert.equal(await verifyOfflinePassword(user, "online-password", record, { storage, cryptoProvider: webcrypto }), true);
  assert.equal(await verifyOfflinePassword({ ...user, uid: "other-account" }, "online-password", record, { storage, cryptoProvider: webcrypto }), false);

  const copiedStorage = memoryStorage();
  copiedStorage.setItem("rc-manager-offline-unlock-v1:account-1", JSON.stringify(record));
  assert.equal(await verifyOfflinePassword(user, "online-password", record, { storage: copiedStorage, cryptoProvider: webcrypto }), false);
});

test("offline unlock configuration requires a valid account", async () => {
  await assert.rejects(
    configureOfflineUnlock({ uid: "account-1" }, "password", {
      storage: memoryStorage(),
      cryptoProvider: webcrypto,
    }),
    /vincular o desbloqueio offline/
  );
});
