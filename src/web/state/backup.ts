import { DIFFICULTY_TIERS } from '../../core/index.ts';
import type { DifficultyTier } from '../../core/types.ts';
import { getLocalDateKey, isValidDateKey } from '../packs/daily.ts';
import type { StorageAdapter } from '../storage/adapter.ts';
import {
  DEFAULT_SETTINGS,
  createEmptyPlayerStats,
  normalizePlayerStats,
  type GameSettings,
  type PlayedIndexMap,
  type PlayerStats,
  type TierStats,
} from './game-store.ts';
import { savePlayedProgress, saveSettings, saveStats } from './persistence.ts';
import {
  createEmptyCycles,
  decodePlayedProgress,
  mergePlayedProgress,
  normalizePlayedProgress,
  serializePlayedV2,
  type PlayedProgress,
  type SerializedPlayedV2,
} from './played-bitset.ts';

export const BACKUP_APP_ID = '17sudoku';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 1024 * 1024; // 1 MiB ceiling against accidental huge files

export interface ProgressBackupV1 {
  readonly app: typeof BACKUP_APP_ID;
  readonly version: typeof BACKUP_VERSION;
  readonly exportedAt: string;
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: SerializedPlayedV2;
}

export interface ParsedProgressBackup {
  readonly exportedAt: string;
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
}

export type ParseBackupResult =
  | { readonly ok: true; readonly backup: ParsedProgressBackup }
  | { readonly ok: false; readonly error: string };

export interface ApplyBackupResult {
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly totalPlayedCount: number;
}

function normalizeSettings(raw: unknown): GameSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<GameSettings>;
  const hasAnyValidField =
    obj.theme !== undefined || obj.inputMode !== undefined || obj.errorMode !== undefined;
  if (!hasAnyValidField) return null;

  return {
    theme:
      obj.theme === 'dark' || obj.theme === 'eyecare' || obj.theme === 'light'
        ? obj.theme
        : DEFAULT_SETTINGS.theme,
    inputMode: obj.inputMode === 'digit-first' ? 'digit-first' : 'cell-first',
    errorMode: obj.errorMode === 'solution' ? 'solution' : 'conflict',
  };
}

function parseLegacyPlayedObject(raw: unknown): PlayedProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<PlayedIndexMap>;
  let foundTierArray = false;
  const indices: Record<DifficultyTier, number[]> = {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
  for (const tier of DIFFICULTY_TIERS) {
    if (Array.isArray(obj[tier])) {
      foundTierArray = true;
      indices[tier] = obj[tier]!.filter(
        (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0,
      );
    }
  }
  if (!foundTierArray) return null;
  return normalizePlayedProgress({
    indices,
    cycles: createEmptyCycles(),
  });
}

export function buildBackupFilename(dateKey: string = getLocalDateKey()): string {
  const safeDate = isValidDateKey(dateKey) ? dateKey : getLocalDateKey();
  return `17sudoku-backup-${safeDate}.json`;
}

export function createProgressBackup(input: {
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly exportedAt?: string;
}): ProgressBackupV1 {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    settings: {
      theme: input.settings.theme,
      inputMode: input.settings.inputMode,
      errorMode: input.settings.errorMode,
    },
    stats: input.stats,
    played: serializePlayedV2(input.played),
  };
}

export function serializeProgressBackup(input: {
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly exportedAt?: string;
}): string {
  return JSON.stringify(createProgressBackup(input), null, 2) + '\n';
}

export function parseProgressBackup(
  jsonText: string,
  todayDateKey: string = getLocalDateKey(),
): ParseBackupResult {
  if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
    return { ok: false, error: '备份文件为空。' };
  }
  if (new TextEncoder().encode(jsonText).byteLength > MAX_BACKUP_BYTES) {
    return { ok: false, error: '备份文件过大（超过 1 MB），请确认选择的是 17 Sudoku 备份文件。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: '文件不是有效的 JSON 格式。' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份文件内容格式不正确。' };
  }

  const data = parsed as Record<string, unknown>;
  if (data.app !== BACKUP_APP_ID) {
    return { ok: false, error: '该文件不是 17 Sudoku 导出的进度备份。' };
  }
  if (data.version !== BACKUP_VERSION) {
    return {
      ok: false,
      error: `不支持的备份版本（${String(data.version ?? '未知')}），请更新应用后重试。`,
    };
  }

  const settings = normalizeSettings(data.settings);
  if (!settings) {
    return { ok: false, error: '备份文件缺少有效的偏好设置（settings）。' };
  }

  if (!data.stats || typeof data.stats !== 'object' || Array.isArray(data.stats)) {
    return { ok: false, error: '备份文件缺少有效的通关统计（stats）。' };
  }
  const stats = normalizePlayerStats(data.stats as Partial<PlayerStats>, todayDateKey);

  const played = decodePlayedProgress(data.played) ?? parseLegacyPlayedObject(data.played);
  if (!played) {
    return { ok: false, error: '备份文件缺少有效的已做题号记录（played）。' };
  }

  const exportedAt =
    typeof data.exportedAt === 'string' && data.exportedAt.length > 0 ? data.exportedAt : '';

  return {
    ok: true,
    backup: {
      exportedAt,
      settings,
      stats,
      played,
    },
  };
}

function mergeBestTime(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/**
 * Idempotently merges two PlayerStats snapshots:
 * - Per tier: takes max counters and minimum non-null bestTimeSec (so re-importing the same backup never double-counts)
 * - Daily: takes the sorted union of completedDates and recomputes streaks
 */
export function mergePlayerStats(
  current: PlayerStats,
  incoming: PlayerStats,
  todayDateKey: string = getLocalDateKey(),
): PlayerStats {
  const base = createEmptyPlayerStats();
  const tiers = { ...base.tiers };

  for (const tier of DIFFICULTY_TIERS) {
    const a: TierStats = current.tiers[tier];
    const b: TierStats = incoming.tiers[tier];
    tiers[tier] = {
      completedCount: Math.max(a.completedCount, b.completedCount),
      bestTimeSec: mergeBestTime(a.bestTimeSec, b.bestTimeSec),
      totalTimeSec: Math.max(a.totalTimeSec, b.totalTimeSec),
      mistakeFreeCount: Math.max(a.mistakeFreeCount, b.mistakeFreeCount),
      noHintCount: Math.max(a.noHintCount, b.noHintCount),
    };
  }

  const completedDates = Array.from(
    new Set([...current.daily.completedDates, ...incoming.daily.completedDates]),
  );

  return normalizePlayerStats(
    {
      tiers,
      daily: {
        completedDates,
        currentStreak: 0,
        bestStreak: Math.max(current.daily.bestStreak, incoming.daily.bestStreak),
        totalCompleted: completedDates.length,
      },
    },
    todayDateKey,
  );
}

export function countTotalPlayedPuzzles(progress: PlayedProgress): number {
  let total = 0;
  for (const tier of DIFFICULTY_TIERS) {
    total += progress.indices[tier].length;
  }
  return total;
}

export async function applyProgressBackup(
  storage: StorageAdapter,
  current: {
    readonly stats: PlayerStats;
    readonly played: PlayedProgress;
  },
  backup: ParsedProgressBackup,
  todayDateKey: string = getLocalDateKey(),
): Promise<ApplyBackupResult> {
  const mergedStats = mergePlayerStats(current.stats, backup.stats, todayDateKey);
  const mergedPlayedLocal = mergePlayedProgress(current.played, backup.played);

  await saveSettings(storage, backup.settings);
  await saveStats(storage, mergedStats);
  const persistedPlayed = await savePlayedProgress(storage, mergedPlayedLocal);

  return {
    settings: backup.settings,
    stats: mergedStats,
    played: persistedPlayed,
    totalPlayedCount: countTotalPlayedPuzzles(persistedPlayed),
  };
}
