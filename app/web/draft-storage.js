const databaseName = "markdown-to-word";
const storeName = "drafts";
const key = "current";
let opening;

function database() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Another tab is blocking draft storage."));
    });
  }
  return opening;
}

async function useDraft(mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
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
export const storeHistory = (entries) => useDraft("readwrite", (store) => store.put(entries, "history"));
export const deleteHistory = () => useDraft("readwrite", (store) => store.delete("history"));
export async function appendHistory(entry) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    let entries;
    const request = store.get("history");
    request.onsuccess = () => {
      entries = [entry, ...(request.result || [])].slice(0, 15);
      store.put(entries, "history");
    };
    transaction.oncomplete = () => resolve(entries);
    transaction.onabort = () => reject(transaction.error || request.error);
  });
}
export const loadTemplates = () => useDraft("readonly", (store) => store.get("templates"));
export const storeTemplates = (templates) => useDraft("readwrite", (store) => store.put(templates, "templates"));
