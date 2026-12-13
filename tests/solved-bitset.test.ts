import { describe, expect, it } from 'vitest';
import {
  ChromeStorageAdapter,
  SYNC_ITEM_MAX_BYTES,
  measureStorageItemBytes,
  type ChromeStorageAreaLike,
  type ChromeStorageChangeLike,
  type ChromeStorageChangedCallback,
  type ChromeStorageChangedEventLike,
} from '../src/extension/chrome-storage.ts';
import {
  KEY_SOLVED_V1,
  loadSolvedProgress,
  resetSolvedProgress,
  saveSolvedProgress,
} from '../src/web/state/persistence.ts';
import { DEFAULT_MAX_INDEX } from '../src/web/state/played-bitset.ts';
import {
  addSolvedClue17Index,
  areSolvedProgressEqual,
  createEmptySolvedProgress,
  decodeSolvedProgress,
  mergeSolvedProgress,
  serializeSolvedV1,
  type SolvedProgress,
} from '../src/web/state/solved-bitset.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';

class SimpleMockArea implements ChromeStorageAreaLike {
  readonly data = new Map<string, unknown>();

  async get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    if (typeof keys === 'string') {
      if (this.data.has(keys)) out[keys] = structuredClone(this.data.get(keys));
      return out;
    }
    for (const [k, v] of this.data.entries()) {
      out[k] = structuredClone(v);
    }
    return out;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) {
      this.data.set(k, structuredClone(v));
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) this.data.delete(k);
  }
}

class SimpleMockChangedEvent implements ChromeStorageChangedEventLike {
  readonly listeners = new Set<ChromeStorageChangedCallback>();
  addListener(cb: ChromeStorageChangedCallback): void {
    this.listeners.add(cb);
  }
  removeListener(cb: ChromeStorageChangedCallback): void {
    this.listeners.delete(cb);
  }
  emit(changes: Record<string, ChromeStorageChangeLike>, areaName: string): void {
    for (const cb of this.listeners) cb(changes, areaName);
  }
}

describe('solved-bitset (17-clue independent solved progress)', () => {
  it('encodes and decodes 17-clue solved indices losslessly and stays ~200 bytes at 1,000 puzzles', () => {
    const empty = createEmptySolvedProgress();
    expect(serializeSolvedV1(empty)).toEqual({ version: 1, clue17: '' });
    expect(decodeSolvedProgress({ version: 1, clue17: '' })).toEqual(empty);

    const all1000 = Array.from({ length: 1000 }, (_, i) => i);
    const full: SolvedProgress = { clue17: all1000 };
    const serialized = serializeSolvedV1(full);
    expect(serialized.version).toBe(1);
    expect(serialized.clue17.length).toBe(168);

    const byteSize = measureStorageItemBytes(KEY_SOLVED_V1, serialized);
    expect(byteSize).toBeLessThan(240);
    expect(byteSize).toBeLessThan(SYNC_ITEM_MAX_BYTES);
    expect(decodeSolvedProgress(serialized)).toEqual(full);
  });

  it('adds solved indices idempotently, keeps sorted order, and ignores out-of-range indices', () => {
    let progress = createEmptySolvedProgress();
    expect(addSolvedClue17Index(progress, -1)).toBe(progress);
    expect(addSolvedClue17Index(progress, DEFAULT_MAX_INDEX)).toBe(progress);
    expect(addSolvedClue17Index(progress, 3.5)).toBe(progress);

    progress = addSolvedClue17Index(progress, 42);
    progress = addSolvedClue17Index(progress, 7);
    progress = addSolvedClue17Index(progress, 999);
    expect(progress.clue17).toEqual([7, 42, 999]);

    // Adding an already-solved index returns the exact same reference
    expect(addSolvedClue17Index(progress, 42)).toBe(progress);
  });

  it('rejects malformed payloads gracefully and merges via commutative set union', () => {
    expect(decodeSolvedProgress(null)).toBeNull();
    expect(decodeSolvedProgress([])).toBeNull();
    expect(decodeSolvedProgress({ version: 2, clue17: '' })).toBeNull();
    expect(decodeSolvedProgress({ version: 1, clue17: 123 })).toBeNull();

    const a: SolvedProgress = { clue17: [0, 5, 17, 42] };
    const b: SolvedProgress = { clue17: [5, 18, 999] };
    const mergedAB = mergeSolvedProgress(a, b);
    const mergedBA = mergeSolvedProgress(b, a);
    expect(mergedAB.clue17).toEqual([0, 5, 17, 18, 42, 999]);
    expect(areSolvedProgressEqual(mergedAB, mergedBA)).toBe(true);
  });

  it('merges latest persisted state in saveSolvedProgress and clears cleanly via resetSolvedProgress', async () => {
    const storage = new MemoryStorageAdapter();
    expect(await loadSolvedProgress(storage)).toEqual(createEmptySolvedProgress());

    await saveSolvedProgress(storage, { clue17: [1, 3, 5] });
    const merged = await saveSolvedProgress(storage, { clue17: [2, 3, 99] });
    expect(merged.clue17).toEqual([1, 2, 3, 5, 99]);
    expect(await loadSolvedProgress(storage)).toEqual(merged);

    const cleared = await resetSolvedProgress(storage);
    expect(cleared).toEqual(createEmptySolvedProgress());
    expect(await loadSolvedProgress(storage)).toEqual(createEmptySolvedProgress());
  });

  it('routes solved:v1 to chrome.storage.sync and delivers sync subscription events', async () => {
    const local = new SimpleMockArea();
    const sync = new SimpleMockArea();
    const onChanged = new SimpleMockChangedEvent();
    const adapter = new ChromeStorageAdapter({ local, sync, onChanged });

    const saved = await saveSolvedProgress(adapter, { clue17: [0, 17, 170] });
    expect(sync.data.has(KEY_SOLVED_V1)).toBe(true);
    expect(local.data.has(KEY_SOLVED_V1)).toBe(false);
    expect(await loadSolvedProgress(adapter)).toEqual(saved);

    const received: unknown[] = [];
    const unsub = adapter.subscribe((key, val) => {
      if (key === KEY_SOLVED_V1) received.push(val);
    });
    const incoming = serializeSolvedV1({ clue17: [17, 500] });
    onChanged.emit({ [KEY_SOLVED_V1]: { newValue: incoming } }, 'sync');
    expect(received).toEqual([incoming]);
    unsub();
  });
});
