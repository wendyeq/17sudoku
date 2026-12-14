import { DIFFICULTY_TIERS } from '../../core/constants.ts';
import type { DifficultyTier } from '../../core/types.ts';
import { getLocalDateKey, isValidDateKey } from '../packs/daily.ts';
import type { StorageAdapter } from '../storage/adapter.ts';
import {
  mergePlayerStats,
  normalizePlayerStats,
  parseGameSettings,
  type GameSettings,
  type PlayedIndexMap,
  type PlayerStats,
} from './board-state.ts';
import {
  saveMergedStats,
  savePlayedProgress,
  saveSettings,
  saveSolvedProgress,
} from './persistence.ts';
import {
  createEmptyCycles,
  decodePlayedProgress,
  mergePlayedProgress,
  normalizePlayedProgress,
  serializePlayedV2,
  type PlayedProgress,
  type SerializedPlayedV2,
} from './played-bitset.ts';
import {
  createEmptySolvedProgress,
  decodeSolvedProgress,
  mergeSolvedProgress,
  serializeSolvedV1,
  type SerializedSolvedV1,
  type SolvedProgress,
} from './solved-bitset.ts';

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
  readonly solved?: SerializedSolvedV1;
}

export interface ParsedProgressBackup {
  readonly exportedAt: string;
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly solved: SolvedProgress;
}

export type ParseBackupResult =
  | { readonly ok: true; readonly backup: ParsedProgressBackup }
  | { readonly ok: false; readonly error: string };

export interface ApplyBackupResult {
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly solved: SolvedProgress;
  readonly totalPlayedCount: number;
  readonly solvedClue17Count: number;
}

export { mergePlayerStats };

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
  readonly solved?: SolvedProgress;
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
    solved: serializeSolvedV1(input.solved ?? createEmptySolvedProgress()),
  };
}

export function serializeProgressBackup(input: {
  readonly settings: GameSettings;
  readonly stats: PlayerStats;
  readonly played: PlayedProgress;
  readonly solved?: SolvedProgress;
  readonly exportedAt?: string;
}): string {
  return JSON.stringify(createProgressBackup(input), null, 2) + '\n';
}

export function parseProgressBackup(
  jsonText: string,
  todayDateKey: string = getLocalDateKey(),
): ParseBackupResult {
  if (typeof jsonText !== 'string') {
    return { ok: false, error: '备份内容为空。' };
  }
  const normalized = jsonText.replace(/^\uFEFF/, '').trim();
  if (normalized.length === 0) {
    return { ok: false, error: '备份内容为空。' };
  }
  if (new TextEncoder().encode(normalized).byteLength > MAX_BACKUP_BYTES) {
    return { ok: false, error: '备份内容过大（超过 1 MB），请确认是 17 Sudoku 备份数据。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
  } catch {
    return { ok: false, error: '内容不是有效的 JSON 格式。' };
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

  const settings = parseGameSettings(data.settings);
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

  let solved = createEmptySolvedProgress();
  if (data.solved !== undefined) {
    const decodedSolved = decodeSolvedProgress(data.solved);
    if (!decodedSolved) {
      return { ok: false, error: '备份文件包含无效的 17 提示已解记录（solved）。' };
    }
    solved = decodedSolved;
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
      solved,
    },
  };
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
    readonly solved?: SolvedProgress;
  },
  backup: ParsedProgressBackup,
  todayDateKey: string = getLocalDateKey(),
): Promise<ApplyBackupResult> {
  const mergedStatsLocal = mergePlayerStats(current.stats, backup.stats, todayDateKey);
  const mergedPlayedLocal = mergePlayedProgress(current.played, backup.played);
  const mergedSolvedLocal = mergeSolvedProgress(
    current.solved ?? createEmptySolvedProgress(),
    backup.solved,
  );

  await saveSettings(storage, backup.settings);
  const persistedStats = await saveMergedStats(storage, mergedStatsLocal, todayDateKey);
  const persistedPlayed = await savePlayedProgress(storage, mergedPlayedLocal);
  const persistedSolved = await saveSolvedProgress(storage, mergedSolvedLocal);

  return {
    settings: backup.settings,
    stats: persistedStats,
    played: persistedPlayed,
    solved: persistedSolved,
    totalPlayedCount: countTotalPlayedPuzzles(persistedPlayed),
    solvedClue17Count: persistedSolved.clue17.length,
  };
}
