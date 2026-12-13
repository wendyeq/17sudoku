/**
 * Async storage abstraction designed for zero-refactor reuse in Chrome MV3
 * (where localStorage/IndexedDB can be swapped for chrome.storage.local).
 */
export type StorageChangeListener = (key: string, newValue: unknown) => void;

export interface StorageAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  subscribe?(listener: StorageChangeListener): () => void;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    if (!this.store.has(key)) return null;
    return this.store.get(key) as T;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export class LocalStorageAdapter implements StorageAdapter {
  private readonly prefix: string;
  private readonly fallback = new MemoryStorageAdapter();

  constructor(prefix = '17sudoku:') {
    this.prefix = prefix;
  }

  private getNativeStorage(): Storage | null {
    try {
      if (typeof globalThis.localStorage === 'undefined') return null;
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const storage = this.getNativeStorage();
    if (!storage) return this.fallback.get<T>(key);
    try {
      const raw = storage.getItem(this.prefix + key);
      if (raw === null) return null;
      return JSON.parse(raw) as T;
    } catch {
      return this.fallback.get<T>(key);
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const storage = this.getNativeStorage();
    if (!storage) {
      await this.fallback.set(key, value);
      return;
    }
    try {
      storage.setItem(this.prefix + key, JSON.stringify(value));
    } catch {
      await this.fallback.set(key, value);
    }
  }

  async remove(key: string): Promise<void> {
    const storage = this.getNativeStorage();
    if (!storage) {
      await this.fallback.remove(key);
      return;
    }
    try {
      storage.removeItem(this.prefix + key);
    } catch {
      await this.fallback.remove(key);
    }
  }
}

const IDB_DB_NAME = '17sudoku-cache-v1';
const IDB_STORE_NAME = 'kv';

export class IndexedDbStorageAdapter implements StorageAdapter {
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly fallback = new MemoryStorageAdapter();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  constructor(dbName = IDB_DB_NAME, storeName = IDB_STORE_NAME) {
    this.dbName = dbName;
    this.storeName = storeName;
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof globalThis.indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }
    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = globalThis.indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async get<T>(key: string): Promise<T | null> {
    const db = await this.openDb();
    if (!db) return this.fallback.get<T>(key);
    return new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.get(key);
        req.onsuccess = () => {
          const result = req.result;
          resolve(result === undefined ? null : (result as T));
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async set<T>(key: string, value: T): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.set(key, value);
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async remove(key: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.remove(key);
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export interface StorageBundle {
  readonly stateStorage: StorageAdapter;
  readonly packCache: StorageAdapter;
}

let activeBundle: StorageBundle | null = null;

export function getWebStorage(): StorageBundle {
  if (!activeBundle) {
    activeBundle = {
      stateStorage: new LocalStorageAdapter('17sudoku:'),
      packCache: new IndexedDbStorageAdapter(),
    };
  }
  return activeBundle;
}

export function setStorageBundle(bundle: StorageBundle | null): void {
  activeBundle = bundle;
}
