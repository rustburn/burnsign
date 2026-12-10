const IDB_NAME = 'signcraft_binaries_db';
const IDB_VERSION = 2;
const IDB_STORE = 'doc_binaries';
const IDB_PDF_STORE = 'converted_pdfs';

function openBinaryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
        if (!database.objectStoreNames.contains(IDB_PDF_STORE)) {
          database.createObjectStore(IDB_PDF_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveConvertedPdfToIndexedDB(
  cacheKey: string,
  pdfBytes: Uint8Array
): Promise<void> {
  if (!cacheKey || !pdfBytes || pdfBytes.length === 0) return;
  const database = await openBinaryDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_PDF_STORE, 'readwrite');
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      tx.objectStore(IDB_PDF_STORE).put(copy.buffer, cacheKey);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function loadConvertedPdfFromIndexedDB(
  cacheKey: string
): Promise<Uint8Array | null> {
  if (!cacheKey) return null;
  const database = await openBinaryDb();
  if (!database) return null;
  return new Promise<Uint8Array | null>((resolve) => {
    try {
      const tx = database.transaction(IDB_PDF_STORE, 'readonly');
      const req = tx.objectStore(IDB_PDF_STORE).get(cacheKey);
      req.onsuccess = () => {
        const res = req.result;
        database.close();
        if (res instanceof ArrayBuffer && res.byteLength > 0) {
          resolve(new Uint8Array(res));
        } else if (res instanceof Uint8Array && res.byteLength > 0) {
          resolve(res);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        database.close();
        resolve(null);
      };
    } catch {
      database.close();
      resolve(null);
    }
  });
}

export async function saveBinaryToIndexedDB(docId: string, base64: string): Promise<void> {
  if (!docId || !base64) return;
  const database = await openBinaryDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(base64, docId);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function loadBinaryFromIndexedDB(docId: string): Promise<string | null> {
  if (!docId) return null;
  const database = await openBinaryDb();
  if (!database) return null;
  return new Promise<string | null>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(docId);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        database.close();
        resolve(val);
      };
      req.onerror = () => {
        database.close();
        resolve(null);
      };
    } catch {
      database.close();
      resolve(null);
    }
  });
}

export async function deleteBinaryFromIndexedDB(docId: string): Promise<void> {
  if (!docId) return;
  const database = await openBinaryDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const storeNames = database.objectStoreNames.contains(IDB_PDF_STORE)
        ? [IDB_STORE, IDB_PDF_STORE]
        : [IDB_STORE];
      const tx = database.transaction(storeNames, 'readwrite');
      tx.objectStore(IDB_STORE).delete(docId);
      if (database.objectStoreNames.contains(IDB_PDF_STORE)) {
        const pdfStore = tx.objectStore(IDB_PDF_STORE);
        const keyCursorReq = pdfStore.openKeyCursor();
        keyCursorReq.onsuccess = () => {
          const cursor = keyCursorReq.result;
          if (cursor) {
            if (typeof cursor.key === 'string' && cursor.key.startsWith(`${docId}:`)) {
              pdfStore.delete(cursor.key);
            }
            cursor.continue();
          }
        };
      }
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function clearAllIndexedDBCache(): Promise<void> {
  const database = await openBinaryDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const storeNames: string[] = [];
      if (database.objectStoreNames.contains(IDB_STORE)) storeNames.push(IDB_STORE);
      if (database.objectStoreNames.contains(IDB_PDF_STORE)) storeNames.push(IDB_PDF_STORE);
      if (storeNames.length === 0) {
        database.close();
        resolve();
        return;
      }
      const tx = database.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}
