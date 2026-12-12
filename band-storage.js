const KEEP_SECONDS = 7 * 86400;
const WRITE_CHUNK = 64;

function complete(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Speichern abgebrochen.'));
  });
}

export async function openLog() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('neverrest-training', 1);
    request.onupgradeneeded = () => {
      const rows = request.result.createObjectStore('records', {keyPath: ['device', 'stream', 'seq']});
      rows.createIndex('byTime', ['device', 'time']);
      request.result.createObjectStore('devices', {keyPath: 'device'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();

  async function write(device, rows, cursor) {
    const stores = cursor ? ['records', 'devices'] : ['records'];
    const tx = db.transaction(stores, 'readwrite');
    const done = complete(tx);
    const all = tx.objectStore('records');
    for (const row of rows) all.put({...row, device});
    if (cursor) tx.objectStore('devices').put({...cursor, device});
    await done;
  }

  return {
    async persist(device, records, cursor) {
      for (let i = 0; i + WRITE_CHUNK < records.length; i += WRITE_CHUNK) {
        await write(device, records.slice(i, i + WRITE_CHUNK));
      }
      const lastChunk = records.length ? Math.floor((records.length - 1) / WRITE_CHUNK) * WRITE_CHUNK : 0;
      if (records.length || cursor) await write(device, records.slice(lastChunk), cursor);
    },
    async status(device) {
      const tx = db.transaction(['records', 'devices']);
      const done = complete(tx);
      const index = tx.objectStore('records').index('byTime');
      const unknown = index.count(IDBKeyRange.only([device, 0]));
      const count = index.count(IDBKeyRange.bound([device, 1], [device, 0x7fffffff]));
      const cursor = tx.objectStore('devices').get(device);
      await done;
      return {cursor: cursor.result, unknown: unknown.result, count: count.result};
    },
    async range(device, start, end) {
      const tx = db.transaction('records');
      const done = complete(tx);
      const rows = tx.objectStore('records').index('byTime')
        .getAll(IDBKeyRange.bound([device, start], [device, end]));
      await done;
      return rows.result;
    },
    async all() {
      const tx = db.transaction('records');
      const done = complete(tx);
      const rows = tx.objectStore('records').getAll();
      await done;
      return rows.result;
    },
    async clear() {
      const tx = db.transaction(['records', 'devices'], 'readwrite');
      const done = complete(tx);
      tx.objectStore('records').clear();
      tx.objectStore('devices').clear();
      await done;
    },
    async trim(device) {
      const cutoff = Math.floor(Date.now() / 1000) - KEEP_SECONDS;
      const tx = db.transaction('records', 'readwrite');
      const done = complete(tx);
      const request = tx.objectStore('records').index('byTime')
        .openCursor(IDBKeyRange.bound([device, 1], [device, cutoff]));
      request.onsuccess = () => {
        const row = request.result;
        if (row) {
          row.delete();
          row.continue();
        }
      };
      await done;
    },
  };
}
