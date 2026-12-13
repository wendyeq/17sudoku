import { afterEach, describe, expect, it } from 'vitest';
import {
  ChromeStorageAdapter,
  SYNC_ITEM_MAX_BYTES,
  createChromeStorageBundle,
  measureStorageItemBytes,
  type ChromeStorageApiLike,
  type ChromeStorageAreaLike,
  type ChromeStorageChangeLike,
  type ChromeStorageChangedCallback,
  type ChromeStorageChangedEventLike,
} from '../src/extension/chrome-storage.ts';
import {
  encodeIndicesToBase64,
  serializePlayedV2,
} from '../src/web/state/played-bitset.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';

class MockChromeChangedEvent implements ChromeStorageChangedEventLike {
  readonly listeners = new Set<ChromeStorageChangedCallback>();

  addListener(callback: ChromeStorageChangedCallback): void {
    this.listeners.add(callback);
  }

  removeListener(callback: ChromeStorageChangedCallback): void {
    this.listeners.delete(callback);
  }

  emit(changes: Record<string, ChromeStorageChangeLike>, areaName: string): void {
    for (const listener of Array.from(this.listeners)) {
      listener(changes, areaName);
    }
  }
}

class MockChromeStorageArea implements ChromeStorageAreaLike {
  readonly data = new Map<string, unknown>();
  failGet = false;
  failSet = false;
  failRemove = false;
  getCalls = 0;
  setCalls = 0;
  removeCalls = 0;

  async get(
    keys?: string | string[] | Record<string, unknown> | null,
  ): Promise<Record<string, unknown>> {
    this.getCalls++;
    if (this.failGet) {
      throw new Error('Simulated storage.get failure');
    }
    const out: Record<string, unknown> = {};
    if (typeof keys === 'string') {
      if (this.data.has(keys)) {
        out[keys] = structuredClone(this.data.get(keys));
      }
      return out;
    }
    if (Array.isArray(keys)) {
      for (const k of keys) {
        if (this.data.has(k)) {
          out[k] = structuredClone(this.data.get(k));
        }
      }
      return out;
    }
    for (const [k, v] of this.data.entries()) {
      out[k] = structuredClone(v);
    }
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    this.setCalls++;
    if (this.failSet) {
      throw new Error('Simulated storage.set quota failure');
    }
    for (const [k, v] of Object.entries(items)) {
      this.data.set(k, structuredClone(v));
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    this.removeCalls++;
    if (this.failRemove) {
      throw new Error('Simulated storage.remove failure');
    }
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.data.delete(k);
    }
  }
}

const originalChrome = (globalThis as { chrome?: unknown }).chrome;

afterEach(() => {
  if (originalChrome === undefined) {
    delete (globalThis as { chrome?: unknown }).chrome;
  } else {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  }
});

describe('ChromeStorageAdapter', () => {
  it('routes game:v1 & legacy played:v1 to chrome.storage.local and settings:v1, stats:v1 & played:v2 to chrome.storage.sync', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const adapter = new ChromeStorageAdapter({ local, sync });

    const playedV2 = serializePlayedV2({
      indices: { easy: [0, 1, 2], medium: [42], hard: [], clue17: [999] },
      cycles: { easy: 0, medium: 1, hard: 0, clue17: 0 },
    });

    await adapter.set('game:v1', { version: 1, elapsedSec: 12 });
    await adapter.set('played:v1', { easy: [0, 1], medium: [], hard: [], clue17: [] });
    await adapter.set('played:v2', playedV2);
    await adapter.set('settings:v1', { theme: 'dark', inputMode: 'digit-first', errorMode: 'conflict' });
    await adapter.set('stats:v1', { daily: { completedDates: ['2026-12-12'], currentStreak: 1 } });

    expect(local.data.has('game:v1')).toBe(true);
    expect(local.data.has('played:v1')).toBe(true);
    expect(sync.data.has('game:v1')).toBe(false);
    expect(sync.data.has('played:v1')).toBe(false);

    expect(sync.data.has('played:v2')).toBe(true);
    expect(sync.data.has('settings:v1')).toBe(true);
    expect(sync.data.has('stats:v1')).toBe(true);
    expect(local.data.has('played:v2')).toBe(false);
    expect(local.data.has('settings:v1')).toBe(false);
    expect(local.data.has('stats:v1')).toBe(false);

    expect(await adapter.get('game:v1')).toEqual({ version: 1, elapsedSec: 12 });
    expect(await adapter.get('played:v2')).toEqual(playedV2);
    expect(await adapter.get('settings:v1')).toEqual({
      theme: 'dark',
      inputMode: 'digit-first',
      errorMode: 'conflict',
    });
    expect(await adapter.get('stats:v1')).toEqual({
      daily: { completedDates: ['2026-12-12'], currentStreak: 1 },
    });
  });

  it('auto-degrades sync keys > 7500 UTF-8 bytes to chrome.storage.local and recovers when shrunk', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const adapter = new ChromeStorageAdapter({ local, sync });

    // Start small in sync
    const smallStats = { daily: { completedDates: ['2026-12-12'] } };
    expect(measureStorageItemBytes('stats:v1', smallStats)).toBeLessThanOrEqual(SYNC_ITEM_MAX_BYTES);
    await adapter.set('stats:v1', smallStats);
    expect(sync.data.has('stats:v1')).toBe(true);
    expect(local.data.has('stats:v1')).toBe(false);

    // Grow stats > 7500 bytes (e.g. 650 daily completion dates -> ~8.5 KB)
    const manyDates = Array.from({ length: 650 }, (_, i) => `2025-01-${String(i).padStart(4, '0')}`);
    const largeStats = { daily: { completedDates: manyDates, note: '中文多字节测试' } };
    expect(measureStorageItemBytes('stats:v1', largeStats)).toBeGreaterThan(SYNC_ITEM_MAX_BYTES);

    const syncSetsBefore = sync.setCalls;
    await adapter.set('stats:v1', largeStats);

    // Did not attempt sync.set for oversized payload; moved cleanly to local and cleared stale sync copy
    expect(sync.setCalls).toBe(syncSetsBefore);
    expect(local.data.has('stats:v1')).toBe(true);
    expect(sync.data.has('stats:v1')).toBe(false);
    expect(await adapter.get('stats:v1')).toEqual(largeStats);

    // Shrink back <= 7500 bytes -> returns to sync and clears degraded local copy
    await adapter.set('stats:v1', smallStats);
    expect(sync.data.has('stats:v1')).toBe(true);
    expect(local.data.has('stats:v1')).toBe(false);
    expect(await adapter.get('stats:v1')).toEqual(smallStats);
  });

  it('degrades to local when chrome.storage.sync throws, even if stale sync removal also fails', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const adapter = new ChromeStorageAdapter({ local, sync });

    // Initial write succeeds in sync
    await adapter.set('settings:v1', { theme: 'light' });
    expect(sync.data.get('settings:v1')).toEqual({ theme: 'light' });

    // Sync now fails on both set and remove (e.g. quota/rate limit error)
    sync.failSet = true;
    sync.failRemove = true;

    await adapter.set('settings:v1', { theme: 'eyecare' });

    // Written to local and local takes precedence over stale sync copy
    expect(local.data.get('settings:v1')).toEqual({ theme: 'eyecare' });
    expect(await adapter.get('settings:v1')).toEqual({ theme: 'eyecare' });

    // Removing clears local cleanly without throwing
    await adapter.remove('settings:v1');
    expect(local.data.has('settings:v1')).toBe(false);
  });

  it('falls back gracefully to in-memory storage when both chrome.storage areas fail or are missing', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    local.failSet = true;
    local.failGet = true;
    sync.failSet = true;
    sync.failGet = true;

    const brokenAdapter = new ChromeStorageAdapter({ local, sync });
    await brokenAdapter.set('game:v1', { elapsedSec: 99 });
    expect(await brokenAdapter.get('game:v1')).toEqual({ elapsedSec: 99 });

    await brokenAdapter.remove('game:v1');
    expect(await brokenAdapter.get('game:v1')).toBeNull();

    // Missing globalThis.chrome altogether
    delete (globalThis as { chrome?: unknown }).chrome;
    const noChromeBundle = createChromeStorageBundle();
    await noChromeBundle.stateStorage.set('settings:v1', { theme: 'dark' });
    expect(await noChromeBundle.stateStorage.get('settings:v1')).toEqual({ theme: 'dark' });
  });

  it('createChromeStorageBundle binds globalThis.chrome.storage and uses MemoryStorageAdapter for packCache', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const mockStorage: ChromeStorageApiLike = { local, sync };
    (globalThis as { chrome?: { storage: ChromeStorageApiLike } }).chrome = {
      storage: mockStorage,
    };

    const bundle = createChromeStorageBundle();
    expect(bundle.packCache).toBeInstanceOf(MemoryStorageAdapter);

    await bundle.packCache.set('pack:easy', 'cached-in-ram');
    expect(await bundle.packCache.get('pack:easy')).toBe('cached-in-ram');
    // packCache must never occupy chrome.storage disk quota
    expect(local.setCalls).toBe(0);
    expect(sync.setCalls).toBe(0);

    await bundle.stateStorage.set('settings:v1', { theme: 'eyecare' });
    await bundle.stateStorage.set('game:v1', { elapsedSec: 7 });
    expect(sync.data.get('settings:v1')).toEqual({ theme: 'eyecare' });
    expect(local.data.get('game:v1')).toEqual({ elapsedSec: 7 });
  });

  it('degrades oversized or failing played:v2 writes to local and recovers when sync succeeds', async () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const adapter = new ChromeStorageAdapter({ local, sync });

    const oversized = { version: 2, padding: 'x'.repeat(SYNC_ITEM_MAX_BYTES + 100) };
    await adapter.set('played:v2', oversized);
    expect(local.data.has('played:v2')).toBe(true);
    expect(sync.data.has('played:v2')).toBe(false);
    expect(await adapter.get('played:v2')).toEqual(oversized);

    const compact = {
      version: 2,
      tiers: { easy: encodeIndicesToBase64([0, 5]), medium: '', hard: '', clue17: '' },
      cycles: { easy: 0, medium: 0, hard: 0, clue17: 0 },
    };
    await adapter.set('played:v2', compact);
    expect(sync.data.get('played:v2')).toEqual(compact);
    expect(local.data.has('played:v2')).toBe(false);
  });

  it('subscribes to chrome.storage.onChanged for sync keys only and unsubscribes cleanly', () => {
    const local = new MockChromeStorageArea();
    const sync = new MockChromeStorageArea();
    const onChanged = new MockChromeChangedEvent();
    const adapter = new ChromeStorageAdapter({ local, sync, onChanged });

    const received: Array<{ key: string; newValue: unknown }> = [];
    const unsubscribe = adapter.subscribe((key, newValue) => {
      received.push({ key, newValue });
    });

    expect(onChanged.listeners.size).toBe(1);

    // Local changes and non-sync keys must be ignored
    onChanged.emit({ 'played:v2': { newValue: { version: 2 } } }, 'local');
    onChanged.emit({ 'game:v1': { newValue: { version: 1 } } }, 'sync');
    // Removals (undefined newValue) must be ignored
    onChanged.emit({ 'played:v2': { oldValue: { version: 2 } } }, 'sync');
    expect(received).toEqual([]);

    // Sync update for played:v2, settings:v1, and stats:v1 are delivered
    const incoming = serializePlayedV2({
      indices: { easy: [3, 4], medium: [], hard: [], clue17: [] },
      cycles: { easy: 0, medium: 0, hard: 0, clue17: 0 },
    });
    const incomingSettings = { theme: 'dark', inputMode: 'digit-first', errorMode: 'solution' };
    const incomingStats = { daily: { completedDates: ['2026-12-13'] } };
    onChanged.emit({ 'played:v2': { newValue: incoming } }, 'sync');
    onChanged.emit(
      {
        'settings:v1': { newValue: incomingSettings },
        'stats:v1': { newValue: incomingStats },
      },
      'sync',
    );
    expect(received).toEqual([
      { key: 'played:v2', newValue: incoming },
      { key: 'settings:v1', newValue: incomingSettings },
      { key: 'stats:v1', newValue: incomingStats },
    ]);

    unsubscribe();
    expect(onChanged.listeners.size).toBe(0);

    // No further events after unsubscribe
    onChanged.emit({ 'played:v2': { newValue: incoming } }, 'sync');
    expect(received.length).toBe(3);

    // Safe no-op when onChanged is absent
    const withoutEvents = new ChromeStorageAdapter({ local, sync });
    const noopUnsub = withoutEvents.subscribe(() => {});
    expect(() => noopUnsub()).not.toThrow();
  });
});
