(function () {
  const DB_NAME = "scribble-media";
  const STORE_NAME = "assets";
  let databasePromise;

  function openDatabase() {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Could not open media storage."));
      });
    }
    return databasePromise;
  }

  async function requestStore(mode, operation) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Media storage operation failed."));
      transaction.onabort = () => reject(transaction.error || new Error("Media storage transaction failed."));
    });
  }

  window.ScribbleMedia = {
    get: async id => {
      const record = await requestStore("readonly", store => store.get(id));
      return record ? record.blob : null;
    },
    put: (id, blob) => requestStore("readwrite", store => store.put({ id, blob })),
    delete: id => requestStore("readwrite", store => store.delete(id))
  };
})();
