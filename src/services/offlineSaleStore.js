const databaseName = "rc-manager-offline-sales";

export function createOfflineSaleStore(indexedDB = globalThis.indexedDB) {
  let database;

  function open() {
    if (!indexedDB) return Promise.reject(new Error("Este navegador não permite salvar vendas no aparelho."));
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("sales", { keyPath: "key" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          database = null;
          reject(request.error);
        };
        request.onblocked = () => {
          reject(new Error("Feche as outras abas do RC Manager para liberar o armazenamento local."));
          database = null;
        };
      });
    }
    return database;
  }

  async function execute(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("sales", mode);
      const request = operation(transaction.objectStore("sales"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error("Não foi possível salvar a fila no aparelho."));
      transaction.onerror = () => reject(transaction.error);
    });
  }

  return {
    async list(userId) {
      const entries = await execute("readonly", (store) => store.getAll());
      return entries.filter((entry) => entry.userId === userId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    put(entry) {
      return execute("readwrite", (store) => store.put({
        ...entry, key: `${entry.userId}/${entry.id}`,
      }));
    },
    remove(userId, id) {
      return execute("readwrite", (store) => store.delete(`${userId}/${id}`));
    },
  };
}

export const offlineSaleStore = createOfflineSaleStore();
