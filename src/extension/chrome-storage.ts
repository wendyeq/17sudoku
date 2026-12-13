import {
  MemoryStorageAdapter,
  type StorageAdapter,
  type StorageBundle,
  type StorageChangeListener,
} from '../web/storage/adapter.ts';

/**
 * Safe UTF-8 byte ceiling for a single chrome.storage.sync item
 * (Chrome enforces QUOTA_BYTES_PER_ITEM = 8192 bytes for key + JSON value).
 */
export const SYNC_ITEM_MAX_BYTES = 7500;

/**
 * Keys persisted to chrome.storage.sync for lightweight cross-device preferences, stats,
 * played progress, and 17-clue solved bitset.
 * Large or high-frequency keys (game:v1, legacy played:v1) stay on chrome.storage.local.
 */
export const SYNC_KEYS: ReadonlySet<string> = new Set([
  'settings:v1',
  'stats:v1',
  'played:v2',
  'solved:v1',
]);

export interface ChromeStorageAreaLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface ChromeStorageChangeLike {
  readonly oldValue?: unknown;
  readonly newValue?: unknown;
}

export type ChromeStorageChangedCallback = (
  changes: Record<string, ChromeStorageChangeLike>,
  areaName: string,
) => void;

export interface ChromeStorageChangedEventLike {
  addListener(callback: ChromeStorageChangedCallback): void;
  removeListener(callback: ChromeStorageChangedCallback): void;
}

export interface ChromeStorageApiLike {
  readonly local?: ChromeStorageAreaLike;
  readonly sync?: ChromeStorageAreaLike;
  readonly onChanged?: ChromeStorageChangedEventLike;
}

const textEncoder = new TextEncoder();

export function measureStorageItemBytes(key: string, value: unknown): number {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    return textEncoder.encode(key).byteLength;
  }
  return textEncoder.encode(key).byteLength + textEncoder.encode(serialized).byteLength;
}

function getGlobalChromeStorage(): ChromeStorageApiLike | null {
  const g = globalThis as { readonly chrome?: { readonly storage?: ChromeStorageApiLike } };
  return g.chrome?.storage ?? null;
}

/**
 * Chrome MV3 StorageAdapter:
 * - `game:v1` / legacy `played:v1` (and any non-sync key) -> `chrome.storage.local`
 * - `settings:v1` / `stats:v1` / `played:v2` -> `chrome.storage.sync` when UTF-8 size <= 7500 B;
 *   automatically degrades to `chrome.storage.local` if oversized or if sync throws.
 * - Falls back to in-memory storage if Chrome storage APIs fail unexpectedly.
 */
export class ChromeStorageAdapter implements StorageAdapter {
  private readonly explicitApi: ChromeStorageApiLike | null;
  private readonly fallback = new MemoryStorageAdapter();

  constructor(storageApi?: ChromeStorageApiLike) {
    this.explicitApi = storageApi ?? null;
  }

  private getApi(): ChromeStorageApiLike | null {
    return this.explicitApi ?? getGlobalChromeStorage();
  }

  private isSyncKey(key: string): boolean {
    return SYNC_KEYS.has(key);
  }

  private async safeAreaGet<T>(area: ChromeStorageAreaLike, key: string): Promise<{
    readonly ok: boolean;
    readonly found: boolean;
    readonly value: T | null;
  }> {
    try {
      const result = await area.get(key);
      if (result && Object.prototype.hasOwnProperty.call(result, key) && result[key] !== undefined) {
        return { ok: true, found: true, value: result[key] as T };
      }
      return { ok: true, found: false, value: null };
    } catch {
      return { ok: false, found: false, value: null };
    }
  }

  private async safeAreaSet(area: ChromeStorageAreaLike, key: string, value: unknown): Promise<boolean> {
    try {
      await area.set({ [key]: value });
      return true;
    } catch {
      return false;
    }
  }

  private async safeAreaRemove(area: ChromeStorageAreaLike, key: string): Promise<boolean> {
    try {
      await area.remove(key);
      return true;
    } catch {
      return false;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const api = this.getApi();
    if (!api) {
      return this.fallback.get<T>(key);
    }

    if (this.isSyncKey(key)) {
      // Check local first so a degraded (oversized or sync-error) newer copy takes precedence
      // even if clearing the older sync copy previously failed.
      if (api.local) {
        const localRes = await this.safeAreaGet<T>(api.local, key);
        if (localRes.found) {
          return localRes.value;
        }
      }
      if (api.sync) {
        const syncRes = await this.safeAreaGet<T>(api.sync, key);
        if (syncRes.found) {
          return syncRes.value;
        }
      }
      return this.fallback.get<T>(key);
    }

    if (api.local) {
      const localRes = await this.safeAreaGet<T>(api.local, key);
      if (localRes.found) {
        return localRes.value;
      }
      if (localRes.ok) {
        return null;
      }
    }

    return this.fallback.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    const api = this.getApi();
    if (!api) {
      await this.fallback.set(key, value);
      return;
    }

    if (this.isSyncKey(key)) {
      let byteLength = Number.POSITIVE_INFINITY;
      try {
        byteLength = measureStorageItemBytes(key, value);
      } catch {
        byteLength = Number.POSITIVE_INFINITY;
      }

      if (api.sync && byteLength <= SYNC_ITEM_MAX_BYTES) {
        const synced = await this.safeAreaSet(api.sync, key, value);
        if (synced) {
          // Clear any previously degraded copy in local storage so future reads see synced data
          if (api.local) {
            await this.safeAreaRemove(api.local, key);
          }
          await this.fallback.remove(key);
          return;
        }
      }

      // Oversized (> 7500 B), sync unavailable, or sync write failed -> degrade to local
      if (api.local) {
        const savedLocal = await this.safeAreaSet(api.local, key, value);
        if (savedLocal) {
          if (api.sync) {
            await this.safeAreaRemove(api.sync, key);
          }
          await this.fallback.remove(key);
          return;
        }
      }

      await this.fallback.set(key, value);
      return;
    }

    if (api.local) {
      const savedLocal = await this.safeAreaSet(api.local, key, value);
      if (savedLocal) {
        await this.fallback.remove(key);
        return;
      }
    }

    await this.fallback.set(key, value);
  }

  async remove(key: string): Promise<void> {
    const api = this.getApi();
    if (api) {
      if (this.isSyncKey(key) && api.sync) {
        await this.safeAreaRemove(api.sync, key);
      }
      if (api.local) {
        await this.safeAreaRemove(api.local, key);
      }
    }
    await this.fallback.remove(key);
  }

  subscribe(listener: StorageChangeListener): () => void {
    const api = this.getApi();
    const onChanged = api?.onChanged;
    if (!onChanged) {
      return () => {};
    }

    const handler: ChromeStorageChangedCallback = (changes, areaName) => {
      if (areaName !== 'sync') return;
      for (const [key, change] of Object.entries(changes)) {
        if (!this.isSyncKey(key)) continue;
        if (change && 'newValue' in change && change.newValue !== undefined) {
          listener(key, change.newValue);
        }
      }
    };

    try {
      onChanged.addListener(handler);
    } catch {
      return () => {};
    }

    return () => {
      try {
        onChanged.removeListener(handler);
      } catch {
        // Ignore teardown errors when extension context is unloading
      }
    };
  }
}

/**
 * Builds the Chrome MV3 StorageBundle:
 * - `stateStorage`: ChromeStorageAdapter routing local vs sync with auto-fallback
 * - `packCache`: MemoryStorageAdapter (local extension packs load in < 2 ms without duplicating disk space)
 */
export function createChromeStorageBundle(storageApi?: ChromeStorageApiLike): StorageBundle {
  return {
    stateStorage: new ChromeStorageAdapter(storageApi),
    packCache: new MemoryStorageAdapter(),
  };
}
