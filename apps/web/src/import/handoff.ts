/**
 * A plan dropped on the landing page, carried to the simulator's importer. It stays on this device:
 * IndexedDB on the same origin, read once and deleted. If storage is blocked, the importer just opens empty.
 */
const DB = 'exitus';
const STORE = 'handoff';
const KEY = 'plan';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function putPlan(file: File): Promise<boolean> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ file, at: Date.now() }, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function takePlan(): Promise<File | null> {
  try {
    if (typeof indexedDB === 'undefined') return null;
    const db = await open();
    const v = await new Promise<{ file: File; at: number } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      const get = st.get(KEY);
      get.onsuccess = () => {
        st.delete(KEY);
        resolve(get.result);
      };
      get.onerror = () => reject(get.error);
    });
    db.close();
    // only a plan dropped in the last ten minutes: an old one shouldn't open by surprise
    return v && Date.now() - v.at < 600_000 ? v.file : null;
  } catch {
    return null;
  }
}
