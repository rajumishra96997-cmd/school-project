/* ========== IndexedDB Wrapper (db.js) ========== */
const DB = (() => {
  const DB_NAME = 'StudyManagerDB';
  const DB_VERSION = 1;
  const STORES = {
    subjects: 'subjects',
    chapters: 'chapters',
    sessions: 'sessions',
    pomodoro: 'pomodoro',
    backlogs: 'backlogs',
    settings: 'settings',
    backups: 'backups'
  };

  let db = null;

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains(STORES.subjects)) {
          const s = d.createObjectStore(STORES.subjects, { keyPath: 'id' });
          s.createIndex('name', 'name', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORES.chapters)) {
          const c = d.createObjectStore(STORES.chapters, { keyPath: 'id' });
          c.createIndex('subjectId', 'subjectId', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORES.sessions)) {
          const s = d.createObjectStore(STORES.sessions, { keyPath: 'id' });
          s.createIndex('date', 'date', { unique: false });
          s.createIndex('subjectId', 'subjectId', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORES.pomodoro)) {
          const p = d.createObjectStore(STORES.pomodoro, { keyPath: 'id' });
          p.createIndex('date', 'date', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORES.backlogs)) {
          const b = d.createObjectStore(STORES.backlogs, { keyPath: 'id' });
          b.createIndex('status', 'status', { unique: false });
          b.createIndex('priority', 'priority', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORES.settings)) {
          d.createObjectStore(STORES.settings, { keyPath: 'key' });
        }
        if (!d.objectStoreNames.contains(STORES.backups)) {
          d.createObjectStore(STORES.backups, { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => { db = e.target.result; resolve(db); };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  function _tx(store, mode = 'readonly') {
    const tx = db.transaction(store, mode);
    return tx.objectStore(store);
  }

  function getAll(store) {
    return new Promise((resolve, reject) => {
      const req = _tx(store).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function get(store, id) {
    return new Promise((resolve, reject) => {
      const req = _tx(store).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function put(store, data) {
    return new Promise((resolve, reject) => {
      const req = _tx(store, 'readwrite').put(data);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function add(store, data) {
    return new Promise((resolve, reject) => {
      const req = _tx(store, 'readwrite').add(data);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function remove(store, id) {
    return new Promise((resolve, reject) => {
      const req = _tx(store, 'readwrite').delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function clear(store) {
    return new Promise((resolve, reject) => {
      const req = _tx(store, 'readwrite').clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function clearAll() {
    return new Promise(async (resolve, reject) => {
      try {
        for (const s of Object.values(STORES)) { await clear(s); }
        resolve();
      } catch (e) { reject(e); }
    });
  }

  async function exportAll() {
    const data = {};
    for (const [key, store] of Object.entries(STORES)) {
      data[key] = await getAll(store);
    }
    return data;
  }

  async function importAll(data) {
    for (const [key, store] of Object.entries(STORES)) {
      if (data[key]) {
        await clear(store);
        for (const item of data[key]) {
          await put(store, item);
        }
      }
    }
  }

  // Settings helpers
  async function getSetting(key, defaultVal) {
    const s = await get(STORES.settings, key);
    return s ? s.value : defaultVal;
  }

  async function setSetting(key, value) {
    await put(STORES.settings, { key, value });
  }

  // Storage estimate
  async function getStorageEstimate() {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return `${(est.usage / 1024).toFixed(1)} KB`;
    }
    return 'Unknown';
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
  }

  return {
    open, getAll, get, put, add, remove, clear, clearAll,
    exportAll, importAll, getSetting, setSetting, getStorageEstimate, uid, STORES
  };
})();
