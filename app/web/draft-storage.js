const databaseName = "markdown-to-word";
const databaseVersion = 2;
const storeName = "drafts";
const key = "current";
let connection;

function database() {
  if (connection) return connection.promise;
  const current = {};
  connection = current;
  const reset = () => { if (connection === current) connection = undefined; };
  let timer;
  current.promise = new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion);
    const stop = (message, name) => {
      reset();
      reject(new DOMException(message, name));
    };
    timer = setTimeout(() => stop("Opening draft storage took too long.", "TimeoutError"), 5000);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
      if (!db.objectStoreNames.contains("documents")) {
        db.createObjectStore("documents", { keyPath: "id" }).createIndex("assets", "assetIds", { multiEntry: true });
        db.createObjectStore("document-list", { keyPath: "id" }).createIndex("updated", "updatedAt");
        db.createObjectStore("document-assets", { keyPath: "id" });
        const snapshots = db.createObjectStore("document-snapshots", { keyPath: "id" });
        snapshots.createIndex("assets", "document.assetIds", { multiEntry: true });
        snapshots.createIndex("document", "document.id");
        snapshots.createIndex("date", "date");
        db.createObjectStore("document-state");
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (connection !== current) { db.close(); return; }
      current.db = db;
      db.onclose = reset;
      db.onversionchange = () => { reset(); db.close(); };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => stop("Another tab is blocking draft storage. Close other MdFlow tabs and try again.", "BlockedError");
  }).catch(error => { reset(); throw error; }).finally(() => clearTimeout(timer));
  return current.promise;
}

export async function openTransaction(stores, mode) {
  const db = await database();
  try {
    return db.transaction(stores, mode);
  } catch (error) {
    if (error.name !== "InvalidStateError") throw error;
    if (connection?.db === db) connection = undefined;
    return (await database()).transaction(stores, mode);
  }
}

async function useDraft(mode, operation) {
  const transaction = await openTransaction(storeName, mode);
  return new Promise((resolve, reject) => {
    const request = operation(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || request.error);
    transaction.onerror = () => reject(transaction.error || request.error);
  });
}

export const loadDrafts = () => useDraft("readonly", (store) => store.get(key));
export const storeDrafts = (drafts) => useDraft("readwrite", (store) => store.put(drafts, key));
export const deleteDrafts = () => useDraft("readwrite", (store) => store.delete(key));
export const loadHistory = () => useDraft("readonly", (store) => store.get("history"));
export const deleteHistory = () => useDraft("readwrite", (store) => store.delete("history"));
async function updateRecord(record, update) {
  const transaction = await openTransaction(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const store = transaction.objectStore(storeName);
    let next;
    const request = store.get(record);
    request.onsuccess = () => {
      next = update(request.result);
      store.put(next, record);
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}
export const appendHistory = (entry) => updateRecord("history", (entries) => [entry, ...(entries || [])].slice(0, 15));
export const mergeHistory = (entries) => updateRecord("history", (stored) => {
  const unique = new Map([...(stored || []), ...entries].map(entry => [entry.id, entry]));
  return [...unique.values()].sort((first, second) => second.date - first.date).slice(0, 15);
});
export const loadTemplates = () => useDraft("readonly", (store) => store.get("templates"));
export const saveTemplate = (id, profile) => updateRecord("templates", (templates) => ({ ...templates, [id]: profile }));
