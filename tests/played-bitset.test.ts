import { describe, expect, it } from 'vitest';
import {
  ChromeStorageAdapter,
  SYNC_ITEM_MAX_BYTES,
  measureStorageItemBytes,
  type ChromeStorageAreaLike,
} from '../src/extension/chrome-storage.ts';
import {
  KEY_PLAYED,
  KEY_PLAYED_V2,
  loadPlayedMap,
  loadPlayedProgress,
  savePlayedMap,
  savePlayedProgress,
} from '../src/web/state/persistence.ts';
import {
  DEFAULT_MAX_INDEX,
  arePlayedProgressEqual,
  createEmptyCycles,
  createEmptyPlayedProgress,
  decodeBase64ToIndices,
  decodePlayedProgress,
  encodeIndicesToBase64,
  mergePlayedProgress,
  serializePlayedV2,
  type PlayedProgress,
} from '../src/web/state/played-bitset.ts';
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

describe('played-bitset', () => {
  it('encodes and decodes puzzle indices losslessly across bit/byte boundaries and ignores invalid entries', () => {
    expect(encodeIndicesToBase64([])).toBe('');
    expect(decodeBase64ToIndices('')).toEqual([]);

    const sample = [999, 0, 7, 8, 15, 16, 42, 511, 512, 1023, 7, -1, 1.5, NaN, DEFAULT_MAX_INDEX];
    const encoded = encodeIndicesToBase64(sample);
    expect(decodeBase64ToIndices(encoded)).toEqual([0, 7, 8, 15, 16, 42, 511, 512, 999, 1023]);
  });

  it('compresses a full 4,000-puzzle played state to ~760 bytes, far below chrome.storage.sync quota', () => {
    const all1000 = Array.from({ length: 1000 }, (_, i) => i);
    const full: PlayedProgress = {
      indices: {
        easy: all1000,
        medium: all1000,
        hard: all1000,
        clue17: all1000,
      },
      cycles: {
        easy: 2,
        medium: 1,
        hard: 0,
        clue17: 3,
      },
    };

    const serialized = serializePlayedV2(full);
    expect(serialized.version).toBe(2);
    expect(serialized.tiers.easy.length).toBe(168);

    const byteSize = measureStorageItemBytes(KEY_PLAYED_V2, serialized);
    expect(byteSize).toBeGreaterThan(700);
    expect(byteSize).toBeLessThan(850);
    expect(byteSize).toBeLessThan(SYNC_ITEM_MAX_BYTES);

    const decoded = decodePlayedProgress(serialized);
    expect(decoded).toEqual(full);
  });

  it('handles malformed Base64 and invalid v2 payloads gracefully without throwing', () => {
    expect(decodeBase64ToIndices('%%%not-valid-base64%%%')).toEqual([]);
    expect(decodePlayedProgress(null)).toBeNull();
    expect(decodePlayedProgress({ version: 1, tiers: {} })).toBeNull();
    expect(decodePlayedProgress({ version: 2, tiers: null })).toBeNull();

    const partial = decodePlayedProgress({
      version: 2,
      tiers: { easy: encodeIndicesToBase64([3, 9]), medium: '!!!bad!!!' },
      cycles: { easy: 2, medium: -5, hard: 1.2 },
    });
    expect(partial).toEqual({
      indices: {
        easy: [3, 9],
        medium: [],
        hard: [],
        clue17: [],
      },
      cycles: {
        easy: 2,
        medium: 0,
        hard: 0,
        clue17: 0,
      },
    });
  });

  it('merges same-cycle progress by set union and resolves cross-cycle resets by keeping higher cycle', () => {
    const deviceA: PlayedProgress = {
      indices: {
        easy: [0, 1, 2],
        medium: [0],
        hard: [10, 20],
        clue17: [5],
      },
      cycles: {
        easy: 0,
        medium: 1, // wrapped after 1,000 puzzles and started puzzle #0 in cycle 1
        hard: 0,
        clue17: 2,
      },
    };

    const deviceB: PlayedProgress = {
      indices: {
        easy: [0, 1, 3, 4],
        medium: Array.from({ length: 1000 }, (_, i) => i), // stale cycle 0 full set
        hard: [15, 20],
        clue17: [99],
      },
      cycles: {
        easy: 0,
        medium: 0,
        hard: 1, // B wrapped hard while A is still at cycle 0
        clue17: 2,
      },
    };

    const merged = mergePlayedProgress(deviceA, deviceB);
    expect(merged).toEqual({
      indices: {
        easy: [0, 1, 2, 3, 4],
        medium: [0], // higher cycle 1 wins; stale cycle 0 does not resurrect full bitset
        hard: [15, 20], // B's higher cycle 1 wins
        clue17: [5, 99],
      },
      cycles: {
        easy: 0,
        medium: 1,
        hard: 1,
        clue17: 2,
      },
    });

    expect(arePlayedProgressEqual(merged, mergePlayedProgress(deviceB, deviceA))).toBe(true);
  });

  it('merges latest stored state before writing in savePlayedProgress so slow devices do not clobber newer records', async () => {
    const storage = new MemoryStorageAdapter();

    // Device B writes [0, 1, 2]
    await savePlayedProgress(storage, {
      indices: { easy: [0, 1, 2], medium: [], hard: [], clue17: [] },
      cycles: createEmptyCycles(),
    });

    // Device A had stale local state [0, 1] and newly picks #3
    const merged = await savePlayedProgress(storage, {
      indices: { easy: [0, 1, 3], medium: [4], hard: [], clue17: [] },
      cycles: createEmptyCycles(),
    });

    expect(merged.indices.easy).toEqual([0, 1, 2, 3]);
    expect(merged.indices.medium).toEqual([4]);

    const reloaded = await loadPlayedProgress(storage);
    expect(reloaded).toEqual(merged);
  });

  it('migrates legacy played:v1 into played:v2 on first load, merges with existing sync data, and deletes played:v1', async () => {
    // Case 1: Web/legacy user with only played:v1
    const webStorage = new MemoryStorageAdapter();
    await webStorage.set(KEY_PLAYED, {
      easy: [5, 1, 5, -2],
      medium: [12],
      hard: [],
      clue17: [999],
    });

    const migrated = await loadPlayedProgress(webStorage);
    expect(migrated).toEqual({
      indices: {
        easy: [1, 5],
        medium: [12],
        hard: [],
        clue17: [999],
      },
      cycles: createEmptyCycles(),
    });
    expect(await webStorage.get(KEY_PLAYED)).toBeNull();
    expect(await webStorage.get(KEY_PLAYED_V2)).not.toBeNull();

    // Case 2: Extension user with local played:v1 + remote synced played:v2 (including a wrapped tier)
    const local = new SimpleMockArea();
    const sync = new SimpleMockArea();
    const chromeStorage = new ChromeStorageAdapter({ local, sync });

    local.data.set(KEY_PLAYED, {
      easy: [0, 1, 2],
      medium: Array.from({ length: 1000 }, (_, i) => i),
      hard: [7],
      clue17: [],
    });
    sync.data.set(
      KEY_PLAYED_V2,
      serializePlayedV2({
        indices: { easy: [2, 3, 4], medium: [0], hard: [], clue17: [8] },
        cycles: { easy: 0, medium: 1, hard: 0, clue17: 0 },
      }),
    );

    const merged = await loadPlayedProgress(chromeStorage);
    expect(merged).toEqual({
      indices: {
        easy: [0, 1, 2, 3, 4],
        medium: [0],
        hard: [7],
        clue17: [8],
      },
      cycles: { easy: 0, medium: 1, hard: 0, clue17: 0 },
    });

    // Legacy played:v1 removed from local; merged played:v2 persisted to sync
    expect(local.data.has(KEY_PLAYED)).toBe(false);
    expect(sync.data.has(KEY_PLAYED_V2)).toBe(true);
    expect(decodePlayedProgress(sync.data.get(KEY_PLAYED_V2))).toEqual(merged);
  });

  it('keeps loadPlayedMap / savePlayedMap wrappers compatible with played:v2 and existing cycles', async () => {
    const storage = new MemoryStorageAdapter();
    expect(await loadPlayedProgress(storage)).toEqual(createEmptyPlayedProgress());

    await savePlayedProgress(storage, {
      indices: { easy: [0], medium: [], hard: [], clue17: [] },
      cycles: { easy: 2, medium: 0, hard: 0, clue17: 0 },
    });

    await savePlayedMap(storage, { easy: [1], medium: [3], hard: [], clue17: [] });
    const progress = await loadPlayedProgress(storage);
    expect(progress.cycles.easy).toBe(2);
    expect(progress.indices.easy).toEqual([0, 1]);
    expect(await loadPlayedMap(storage)).toEqual({
      easy: [0, 1],
      medium: [3],
      hard: [],
      clue17: [],
    });
  });
});
