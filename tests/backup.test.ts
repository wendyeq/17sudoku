import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ChromeStorageAdapter,
  type ChromeStorageAreaLike,
} from '../src/extension/chrome-storage.ts';
import { copyTextToClipboard } from '../src/web/utils/clipboard.ts';
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  applyProgressBackup,
  buildBackupFilename,
  mergePlayerStats,
  parseProgressBackup,
  serializeProgressBackup,
} from '../src/web/state/backup.ts';
import {
  createEmptyPlayerStats,
  type GameSettings,
  type PlayerStats,
} from '../src/web/state/game-store.ts';
import {
  KEY_PLAYED_V2,
  KEY_SETTINGS,
  KEY_SOLVED_V1,
  KEY_STATS,
  loadPlayedProgress,
  loadSettings,
  loadSolvedProgress,
  loadStats,
} from '../src/web/state/persistence.ts';
import {
  createEmptyCycles,
  type PlayedProgress,
} from '../src/web/state/played-bitset.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';

class SimpleMockArea implements ChromeStorageAreaLike {
  readonly data = new Map<string, unknown>();

  async get(
    keys?: string | string[] | Record<string, unknown> | null,
  ): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    if (typeof keys === 'string') {
      if (this.data.has(keys)) out[keys] = structuredClone(this.data.get(keys));
      return out;
    }
    if (Array.isArray(keys)) {
      for (const k of keys) {
        if (this.data.has(k)) out[k] = structuredClone(this.data.get(k));
      }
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

describe('progress backup export & import', () => {
  it('round-trips settings, stats, and played progress (with cycles) through JSON', () => {
    const settings: GameSettings = {
      theme: 'dark',
      inputMode: 'digit-first',
      errorMode: 'solution',
    };
    const stats: PlayerStats = {
      tiers: {
        easy: {
          completedCount: 12,
          bestTimeSec: 95,
          totalTimeSec: 1800,
          mistakeFreeCount: 9,
          noHintCount: 11,
        },
        medium: {
          completedCount: 5,
          bestTimeSec: 210,
          totalTimeSec: 1400,
          mistakeFreeCount: 3,
          noHintCount: 4,
        },
        hard: {
          completedCount: 1,
          bestTimeSec: 420,
          totalTimeSec: 420,
          mistakeFreeCount: 0,
          noHintCount: 0,
        },
        clue17: {
          completedCount: 2,
          bestTimeSec: 360,
          totalTimeSec: 810,
          mistakeFreeCount: 1,
          noHintCount: 1,
        },
      },
      daily: {
        completedDates: ['2026-12-11', '2026-12-12', '2026-12-13'],
        currentStreak: 3,
        bestStreak: 5,
        totalCompleted: 3,
      },
    };
    const played: PlayedProgress = {
      indices: {
        easy: [0, 1, 2, 19],
        medium: [0, 4],
        hard: [7],
        clue17: [0, 999],
      },
      cycles: {
        easy: 0,
        medium: 1,
        hard: 0,
        clue17: 2,
      },
    };

    const json = serializeProgressBackup({
      settings,
      stats,
      played,
      exportedAt: '2026-12-13T01:55:00.000Z',
    });

    const rawObj = JSON.parse(json) as Record<string, unknown>;
    expect(rawObj.app).toBe(BACKUP_APP_ID);
    expect(rawObj.version).toBe(BACKUP_VERSION);

    const parsed = parseProgressBackup(json, '2026-12-13');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.backup.exportedAt).toBe('2026-12-13T01:55:00.000Z');
    expect(parsed.backup.settings).toEqual(settings);
    expect(parsed.backup.stats).toEqual(stats);
    expect(parsed.backup.played).toEqual(played);
    expect(buildBackupFilename('2026-12-13')).toBe('17sudoku-backup-2026-12-13.json');
  });

  it('rejects empty, malformed, wrong-app, unsupported-version, missing-field, and oversized backups', () => {
    expect(parseProgressBackup('').ok).toBe(false);
    expect(parseProgressBackup('{not-json').ok).toBe(false);
    expect(parseProgressBackup('[]').ok).toBe(false);
    expect(parseProgressBackup(JSON.stringify({ app: 'other', version: 1 })).ok).toBe(false);
    expect(
      parseProgressBackup(JSON.stringify({ app: BACKUP_APP_ID, version: 99 })).ok,
    ).toBe(false);
    expect(
      parseProgressBackup(
        JSON.stringify({
          app: BACKUP_APP_ID,
          version: 1,
          settings: {},
          stats: createEmptyPlayerStats(),
          played: { version: 2, tiers: {}, cycles: createEmptyCycles() },
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseProgressBackup(
        JSON.stringify({
          app: BACKUP_APP_ID,
          version: 1,
          settings: { theme: 'bogus', inputMode: 'bogus', errorMode: 'bogus' },
          stats: createEmptyPlayerStats(),
          played: { version: 2, tiers: {}, cycles: createEmptyCycles() },
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseProgressBackup(
        JSON.stringify({
          app: BACKUP_APP_ID,
          version: 1,
          settings: { theme: 'light', inputMode: 'cell-first', errorMode: 'conflict' },
          stats: null,
          played: { version: 2, tiers: {}, cycles: createEmptyCycles() },
        }),
      ).ok,
    ).toBe(false);

    const oversized = 'x'.repeat(MAX_BACKUP_BYTES + 10);
    expect(parseProgressBackup(oversized).ok).toBe(false);
  });

  it('accepts legacy array-based played maps inside a backup JSON', () => {
    const json = JSON.stringify({
      app: BACKUP_APP_ID,
      version: 1,
      exportedAt: '2026-12-13T00:00:00.000Z',
      settings: { theme: 'eyecare', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: { easy: [4, 1, 4, -1], medium: [9], hard: [], clue17: [] },
    });

    const parsed = parseProgressBackup(json, '2026-12-13');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.played).toEqual({
      indices: { easy: [1, 4], medium: [9], hard: [], clue17: [] },
      cycles: createEmptyCycles(),
    });
  });

  it('merges PlayerStats idempotently, keeping fastest bestTimeSec and unioning daily dates', () => {
    const current: PlayerStats = {
      tiers: {
        easy: {
          completedCount: 10,
          bestTimeSec: 120,
          totalTimeSec: 1500,
          mistakeFreeCount: 6,
          noHintCount: 8,
        },
        medium: {
          completedCount: 2,
          bestTimeSec: null,
          totalTimeSec: 500,
          mistakeFreeCount: 1,
          noHintCount: 1,
        },
        hard: {
          completedCount: 0,
          bestTimeSec: null,
          totalTimeSec: 0,
          mistakeFreeCount: 0,
          noHintCount: 0,
        },
        clue17: {
          completedCount: 1,
          bestTimeSec: 400,
          totalTimeSec: 400,
          mistakeFreeCount: 1,
          noHintCount: 1,
        },
      },
      daily: {
        completedDates: ['2026-12-10', '2026-12-12'],
        currentStreak: 1,
        bestStreak: 2,
        totalCompleted: 2,
      },
    };

    const incoming: PlayerStats = {
      tiers: {
        easy: {
          completedCount: 8,
          bestTimeSec: 85,
          totalTimeSec: 1200,
          mistakeFreeCount: 7,
          noHintCount: 5,
        },
        medium: {
          completedCount: 4,
          bestTimeSec: 190,
          totalTimeSec: 900,
          mistakeFreeCount: 2,
          noHintCount: 3,
        },
        hard: {
          completedCount: 1,
          bestTimeSec: 310,
          totalTimeSec: 310,
          mistakeFreeCount: 1,
          noHintCount: 0,
        },
        clue17: {
          completedCount: 1,
          bestTimeSec: 450,
          totalTimeSec: 450,
          mistakeFreeCount: 0,
          noHintCount: 1,
        },
      },
      daily: {
        completedDates: ['2026-12-11', '2026-12-12', '2026-12-13'],
        currentStreak: 3,
        bestStreak: 3,
        totalCompleted: 3,
      },
    };

    const merged = mergePlayerStats(current, incoming, '2026-12-13');
    expect(merged.tiers.easy).toEqual({
      completedCount: 10,
      bestTimeSec: 85,
      totalTimeSec: 1500,
      mistakeFreeCount: 7,
      noHintCount: 8,
    });
    expect(merged.tiers.medium.bestTimeSec).toBe(190);
    expect(merged.tiers.hard.completedCount).toBe(1);
    expect(merged.tiers.clue17.bestTimeSec).toBe(400);
    expect(merged.daily).toEqual({
      completedDates: ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'],
      currentStreak: 4,
      bestStreak: 4,
      totalCompleted: 4,
    });

    // Re-importing the exact same backup must be completely idempotent
    const mergedTwice = mergePlayerStats(merged, incoming, '2026-12-13');
    expect(mergedTwice).toEqual(merged);
  });

  it('persists merged backup into ChromeStorageAdapter sync area and preserves higher cycles', async () => {
    const local = new SimpleMockArea();
    const sync = new SimpleMockArea();
    const chromeStorage = new ChromeStorageAdapter({ local, sync });

    const currentPlayed: PlayedProgress = {
      indices: { easy: [0, 1], medium: [0], hard: [], clue17: [] },
      cycles: { easy: 0, medium: 1, hard: 0, clue17: 0 },
    };
    const currentStats = createEmptyPlayerStats();

    const json = serializeProgressBackup({
      settings: { theme: 'eyecare', inputMode: 'digit-first', errorMode: 'solution' },
      stats: {
        ...createEmptyPlayerStats(),
        daily: {
          completedDates: ['2026-12-13'],
          currentStreak: 1,
          bestStreak: 1,
          totalCompleted: 1,
        },
      },
      played: {
        indices: {
          easy: [1, 2, 3],
          medium: [5, 6, 7], // stale cycle 0
          hard: [10],
          clue17: [42],
        },
        cycles: createEmptyCycles(),
      },
    });

    const parsed = parseProgressBackup(json, '2026-12-13');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const applied = await applyProgressBackup(
      chromeStorage,
      { stats: currentStats, played: currentPlayed },
      parsed.backup,
      '2026-12-13',
    );

    expect(applied.played).toEqual({
      indices: {
        easy: [0, 1, 2, 3],
        medium: [0], // higher cycle 1 preserved
        hard: [10],
        clue17: [42],
      },
      cycles: { easy: 0, medium: 1, hard: 0, clue17: 0 },
    });
    expect(applied.totalPlayedCount).toBe(7);

    // All three keys are written to chrome.storage.sync
    expect(sync.data.has(KEY_SETTINGS)).toBe(true);
    expect(sync.data.has(KEY_STATS)).toBe(true);
    expect(sync.data.has(KEY_PLAYED_V2)).toBe(true);

    // Verify reloaded values match
    const memStorage = new MemoryStorageAdapter();
    await applyProgressBackup(
      memStorage,
      { stats: currentStats, played: currentPlayed },
      parsed.backup,
      '2026-12-13',
    );
    expect(await loadSettings(memStorage)).toEqual(applied.settings);
    expect(await loadStats(memStorage, '2026-12-13')).toEqual(applied.stats);
    expect(await loadPlayedProgress(memStorage)).toEqual(applied.played);
  });

  it('round-trips auto theme and falls back to auto for unknown theme values in backup JSON', () => {
    const autoJson = serializeProgressBackup({
      settings: { theme: 'auto', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: {
        indices: { easy: [], medium: [], hard: [], clue17: [] },
        cycles: createEmptyCycles(),
      },
    });
    const parsedAuto = parseProgressBackup(autoJson, '2026-12-13');
    expect(parsedAuto.ok).toBe(true);
    if (parsedAuto.ok) {
      expect(parsedAuto.backup.settings.theme).toBe('auto');
    }

    const unknownThemeJson = JSON.stringify({
      app: BACKUP_APP_ID,
      version: 1,
      exportedAt: '2026-12-13T00:00:00.000Z',
      settings: { theme: 'neon', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: { easy: [], medium: [], hard: [], clue17: [] },
    });
    const parsedFallback = parseProgressBackup(unknownThemeJson, '2026-12-13');
    expect(parsedFallback.ok).toBe(true);
    if (parsedFallback.ok) {
      expect(parsedFallback.backup.settings.theme).toBe('auto');
    }
  });

  it('round-trips, merges, and keeps backward compatibility for the 17-clue solved bitset', async () => {
    const local = new SimpleMockArea();
    const sync = new SimpleMockArea();
    const chromeStorage = new ChromeStorageAdapter({ local, sync });

    // Export with solved bitset
    const jsonWithSolved = serializeProgressBackup({
      settings: { theme: 'eyecare', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: {
        indices: { easy: [], medium: [], hard: [], clue17: [3, 17, 42] },
        cycles: createEmptyCycles(),
      },
      solved: { clue17: [17, 42] },
    });

    const parsed = parseProgressBackup(jsonWithSolved, '2026-12-13');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.solved).toEqual({ clue17: [17, 42] });

    const applied = await applyProgressBackup(
      chromeStorage,
      {
        stats: createEmptyPlayerStats(),
        played: {
          indices: { easy: [], medium: [], hard: [], clue17: [0] },
          cycles: createEmptyCycles(),
        },
        solved: { clue17: [0, 17] },
      },
      parsed.backup,
      '2026-12-13',
    );
    expect(applied.solved).toEqual({ clue17: [0, 17, 42] });
    expect(applied.solvedClue17Count).toBe(3);
    expect(sync.data.has(KEY_SOLVED_V1)).toBe(true);
    expect(await loadSolvedProgress(chromeStorage)).toEqual({ clue17: [0, 17, 42] });

    // Legacy v1 backup without `solved` field must import cleanly without wiping existing solved progress
    const legacyJson = JSON.stringify({
      app: BACKUP_APP_ID,
      version: 1,
      exportedAt: '2026-12-13T00:00:00.000Z',
      settings: { theme: 'dark', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: { easy: [], medium: [], hard: [], clue17: [] },
    });
    const parsedLegacy = parseProgressBackup(legacyJson, '2026-12-13');
    expect(parsedLegacy.ok).toBe(true);
    if (!parsedLegacy.ok) return;
    expect(parsedLegacy.backup.solved).toEqual({ clue17: [] });

    const mergedLegacy = await applyProgressBackup(
      chromeStorage,
      {
        stats: createEmptyPlayerStats(),
        played: {
          indices: { easy: [], medium: [], hard: [], clue17: [] },
          cycles: createEmptyCycles(),
        },
        solved: applied.solved,
      },
      parsedLegacy.backup,
      '2026-12-13',
    );
    expect(mergedLegacy.solved).toEqual({ clue17: [0, 17, 42] });

    // Malformed `solved` payload is rejected
    const badSolvedJson = JSON.stringify({
      app: BACKUP_APP_ID,
      version: 1,
      settings: { theme: 'dark', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: { easy: [], medium: [], hard: [], clue17: [] },
      solved: { version: 99, clue17: 123 },
    });
    expect(parseProgressBackup(badSolvedJson, '2026-12-13').ok).toBe(false);
  });

  it('accepts UTF-8 BOM and surrounding whitespace when importing pasted backup text', () => {
    const json = serializeProgressBackup({
      settings: { theme: 'eyecare', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: createEmptyPlayerStats(),
      played: {
        indices: { easy: [2], medium: [], hard: [], clue17: [7] },
        cycles: createEmptyCycles(),
      },
      solved: { clue17: [7] },
    });

    const parsed = parseProgressBackup(`\uFEFF\n  ${json}  \n`, '2026-12-13');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.played.indices.easy).toEqual([2]);
    expect(parsed.backup.solved.clue17).toEqual([7]);
  });
});

describe('copyTextToClipboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const ok = await copyTextToClipboard('{"app":"17sudoku"}');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('{"app":"17sudoku"}');
  });

  it('returns false cleanly when clipboard API rejects and no DOM document exists', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const ok = await copyTextToClipboard('{"app":"17sudoku"}');
    expect(ok).toBe(false);
  });
});
