import { DIFFICULTY_TIERS, GRID_SIZE } from '../../core/constants.ts';
import { isTechniqueCode } from '../../core/pack-codec.ts';
import type {
  DiagonalTier,
  DifficultyTier,
  Digit,
  PackEntry,
  SudokuVariant,
} from '../../core/types.ts';
import { DIAGONAL_TIERS } from '../../core/variants.ts';
import { getLocalDateKey, isValidDateKey } from '../packs/daily.ts';
import type { StorageAdapter } from '../storage/adapter.ts';
import {
  DEFAULT_SETTINGS,
  createEmptyDiagonalPlayedMap,
  mergePlayerStats,
  normalizePlayerStats,
  parseGameSettings,
  resolveGameVariant,
  type DiagonalPlayedMap,
  type ErrorCheckMode,
  type GameSettings,
  type GameState,
  type GameStatus,
  type HistorySnapshot,
  type InputMode,
  type PlayedIndexMap,
  type PlayerStats,
  type PuzzleSource,
} from './board-state.ts';
import { gridToString, isValidPuzzleString, parsePuzzle } from './grid-utils.ts';
import {
  createEmptyCycles,
  createEmptyPlayedProgress,
  decodePlayedProgress,
  mergePlayedProgress,
  normalizePlayedProgress,
  serializePlayedV2,
  type PlayedProgress,
} from './played-bitset.ts';
import { normalizeDrillStats, type DrillStats } from './drill-meta.ts';
import {
  createEmptySolvedProgress,
  decodeSolvedProgress,
  mergeSolvedProgress,
  normalizeSolvedProgress,
  serializeSolvedV1,
  type SolvedProgress,
} from './solved-bitset.ts';

export const KEY_GAME = 'game:v1';
export const KEY_DAILY_GAME = 'daily-game:v1';
export const KEY_DIAGONAL_GAME = 'diagonal-game:v1';
export const KEY_DIAGONAL_PLAYED = 'diagonal-played:v1';
export const KEY_ACTIVE_VARIANT = 'active-variant:v1';
export const KEY_SETTINGS = 'settings:v1';
export const KEY_STATS = 'stats:v1';
export const KEY_PLAYED = 'played:v1';
export const KEY_PLAYED_V2 = 'played:v2';
export const KEY_SOLVED_V1 = 'solved:v1';
export const KEY_DRILL_STATS = 'drill-stats:v1';

interface SerializedSnapshot {
  readonly grid: string;
  readonly notes: readonly number[];
  readonly hintCandidates: readonly number[] | null;
  readonly selectedCell: number | null;
}

interface SerializedGameState {
  readonly version: 1;
  readonly variant?: SudokuVariant;
  readonly source: PuzzleSource;
  readonly entry: PackEntry;
  readonly puzzle: string;
  readonly solution: string;
  readonly grid: string;
  readonly notes: readonly number[];
  readonly hintCandidates: readonly number[] | null;
  readonly selectedCell: number | null;
  readonly activeDigit: Digit | null;
  readonly inputMode: InputMode;
  readonly notesMode: boolean;
  readonly errorMode: ErrorCheckMode;
  readonly status: GameStatus;
  readonly isPaused: boolean;
  readonly elapsedSec: number;
  readonly mistakes: number;
  readonly hintsUsed: number;
  readonly undoStack: readonly SerializedSnapshot[];
  readonly redoStack: readonly SerializedSnapshot[];
  readonly statsRecorded: boolean;
  readonly startedAt: number;
}

function serializeSnapshot(snap: HistorySnapshot): SerializedSnapshot {
  return {
    grid: gridToString(snap.grid),
    notes: Array.from(snap.notes),
    hintCandidates: snap.hintCandidates ? Array.from(snap.hintCandidates) : null,
    selectedCell: snap.selectedCell,
  };
}

const VALID_TIERS = new Set<string>(DIFFICULTY_TIERS);

function isDifficultyTier(value: unknown): value is DifficultyTier {
  return typeof value === 'string' && VALID_TIERS.has(value);
}

function isValidCellIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < GRID_SIZE;
}

function isValidDigit(value: unknown): value is Digit {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9;
}

function validatePuzzleSource(raw: unknown): PuzzleSource | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (!isDifficultyTier(obj.tier)) return null;
  if (
    typeof obj.puzzleIndex !== 'number' ||
    !Number.isInteger(obj.puzzleIndex) ||
    obj.puzzleIndex < 0
  ) {
    return null;
  }
  if (obj.kind === 'pack') {
    return { kind: 'pack', tier: obj.tier, puzzleIndex: obj.puzzleIndex };
  }
  if (obj.kind === 'daily' && isValidDateKey(obj.dateKey)) {
    return { kind: 'daily', tier: obj.tier, puzzleIndex: obj.puzzleIndex, dateKey: obj.dateKey };
  }
  return null;
}

function validatePackEntry(raw: unknown): PackEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.puzzle !== 'string' || !isValidPuzzleString(obj.puzzle)) return null;
  if (typeof obj.maxTech !== 'string' || !isTechniqueCode(obj.maxTech)) return null;
  if (typeof obj.score !== 'number' || !Number.isInteger(obj.score) || obj.score < 0) return null;
  if (obj.flag !== 'L' && obj.flag !== 'G') return null;
  if ((obj.flag === 'G') !== (obj.maxTech === 'GUESS')) return null;
  return {
    puzzle: obj.puzzle,
    maxTech: obj.maxTech,
    score: obj.score,
    flag: obj.flag,
  };
}

function deserializeSnapshot(raw: unknown): HistorySnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Partial<SerializedSnapshot>;
  if (typeof obj.grid !== 'string') return null;
  const grid = parsePuzzle(obj.grid);
  if (!grid || !Array.isArray(obj.notes) || obj.notes.length !== GRID_SIZE) return null;
  const notes = new Uint16Array(obj.notes);
  const hintCandidates =
    Array.isArray(obj.hintCandidates) && obj.hintCandidates.length === GRID_SIZE
      ? new Uint16Array(obj.hintCandidates)
      : null;
  return {
    grid,
    notes,
    hintCandidates,
    selectedCell: isValidCellIndex(obj.selectedCell) ? obj.selectedCell : null,
  };
}

export function serializeGameState(state: GameState): SerializedGameState {
  // Keep up to last 200 undo/redo entries in storage to keep localStorage fast & small
  const maxStack = 200;
  return {
    version: 1,
    variant: resolveGameVariant(state),
    source: state.source,
    entry: state.entry,
    puzzle: gridToString(state.puzzle),
    solution: gridToString(state.solution),
    grid: gridToString(state.grid),
    notes: Array.from(state.notes),
    hintCandidates: state.hintCandidates ? Array.from(state.hintCandidates) : null,
    selectedCell: state.selectedCell,
    activeDigit: state.activeDigit,
    inputMode: state.inputMode,
    notesMode: state.notesMode,
    errorMode: state.errorMode,
    status: state.status,
    isPaused: state.isPaused,
    elapsedSec: state.elapsedSec,
    mistakes: state.mistakes,
    hintsUsed: state.hintsUsed,
    undoStack: state.undoStack.slice(-maxStack).map(serializeSnapshot),
    redoStack: state.redoStack.slice(-maxStack).map(serializeSnapshot),
    statsRecorded: state.statsRecorded,
    startedAt: state.startedAt,
  };
}

export function deserializeGameState(raw: unknown): GameState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Partial<SerializedGameState>;
  if (data.version !== 1) return null;
  const source = validatePuzzleSource(data.source);
  const entry = validatePackEntry(data.entry);
  if (!source || !entry) return null;
  if (typeof data.puzzle !== 'string' || typeof data.solution !== 'string' || typeof data.grid !== 'string') {
    return null;
  }

  const puzzle = parsePuzzle(data.puzzle);
  const solution = parsePuzzle(data.solution);
  const grid = parsePuzzle(data.grid);
  if (!puzzle || !solution || !grid) return null;
  if (!Array.isArray(data.notes) || data.notes.length !== GRID_SIZE) return null;

  const notes = new Uint16Array(data.notes);
  const hintCandidates =
    Array.isArray(data.hintCandidates) && data.hintCandidates.length === GRID_SIZE
      ? new Uint16Array(data.hintCandidates)
      : null;

  const undoStack: HistorySnapshot[] = [];
  if (Array.isArray(data.undoStack)) {
    for (const s of data.undoStack) {
      const dec = deserializeSnapshot(s);
      if (dec) undoStack.push(dec);
    }
  }
  const redoStack: HistorySnapshot[] = [];
  if (Array.isArray(data.redoStack)) {
    for (const s of data.redoStack) {
      const dec = deserializeSnapshot(s);
      if (dec) redoStack.push(dec);
    }
  }

  return {
    variant: data.variant === 'diagonal' ? 'diagonal' : 'classic',
    source,
    entry,
    puzzle,
    solution,
    grid,
    notes,
    hintCandidates,
    selectedCell: isValidCellIndex(data.selectedCell) ? data.selectedCell : null,
    activeDigit: isValidDigit(data.activeDigit) ? data.activeDigit : null,
    inputMode: data.inputMode === 'digit-first' ? 'digit-first' : 'cell-first',
    notesMode: Boolean(data.notesMode),
    errorMode: data.errorMode === 'solution' ? 'solution' : 'conflict',
    status: data.status === 'won' ? 'won' : 'playing',
    isPaused: Boolean(data.isPaused) && data.status !== 'won',
    elapsedSec:
      typeof data.elapsedSec === 'number' && Number.isFinite(data.elapsedSec) && data.elapsedSec >= 0
        ? Math.floor(data.elapsedSec)
        : 0,
    mistakes:
      typeof data.mistakes === 'number' && Number.isFinite(data.mistakes) && data.mistakes >= 0
        ? Math.floor(data.mistakes)
        : 0,
    hintsUsed:
      typeof data.hintsUsed === 'number' && Number.isFinite(data.hintsUsed) && data.hintsUsed >= 0
        ? Math.floor(data.hintsUsed)
        : 0,
    undoStack,
    redoStack,
    activeHint: null,
    statsRecorded: Boolean(data.statsRecorded),
    startedAt:
      typeof data.startedAt === 'number' && Number.isFinite(data.startedAt)
        ? data.startedAt
        : Date.now(),
  };
}

export async function saveGameState(storage: StorageAdapter, state: GameState): Promise<void> {
  const serialized = serializeGameState(state);
  if (resolveGameVariant(state) === 'diagonal') {
    await storage.set(KEY_DIAGONAL_GAME, serialized);
    return;
  }
  if (state.source.kind === 'daily') {
    await Promise.all([
      storage.set(KEY_GAME, serialized),
      storage.set(KEY_DAILY_GAME, serialized),
    ]);
    return;
  }
  await storage.set(KEY_GAME, serialized);
}

export async function loadGameState(
  storage: StorageAdapter,
  variant: SudokuVariant = 'classic',
): Promise<GameState | null> {
  const key = variant === 'diagonal' ? KEY_DIAGONAL_GAME : KEY_GAME;
  const raw = await storage.get<unknown>(key);
  const state = deserializeGameState(raw);
  if (!state) return null;
  if (variant === 'diagonal' && resolveGameVariant(state) !== 'diagonal') return null;
  return state;
}

export async function loadActiveVariant(storage: StorageAdapter): Promise<SudokuVariant> {
  const raw = await storage.get<unknown>(KEY_ACTIVE_VARIANT);
  return raw === 'diagonal' ? 'diagonal' : 'classic';
}

export async function saveActiveVariant(
  storage: StorageAdapter,
  variant: SudokuVariant,
): Promise<void> {
  await storage.set(KEY_ACTIVE_VARIANT, variant);
}

export async function loadDiagonalPlayedMap(
  storage: StorageAdapter,
): Promise<DiagonalPlayedMap> {
  const raw = await storage.get<Partial<Record<DiagonalTier, unknown>>>(KEY_DIAGONAL_PLAYED);
  const out: Record<DiagonalTier, number[]> = { easy: [], medium: [], hard: [] };
  if (raw && typeof raw === 'object') {
    for (const tier of DIAGONAL_TIERS) {
      if (Array.isArray(raw[tier])) {
        out[tier] = Array.from(
          new Set(
            (raw[tier] as unknown[]).filter(
              (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0,
            ),
          ),
        );
      }
    }
  }
  return out;
}

export async function saveDiagonalPlayedMap(
  storage: StorageAdapter,
  map: DiagonalPlayedMap,
): Promise<void> {
  const clean = createEmptyDiagonalPlayedMap();
  const payload: Record<DiagonalTier, number[]> = {
    easy: [...(map.easy ?? clean.easy)],
    medium: [...(map.medium ?? clean.medium)],
    hard: [...(map.hard ?? clean.hard)],
  };
  await storage.set(KEY_DIAGONAL_PLAYED, payload);
}

export async function saveDailyGameState(storage: StorageAdapter, state: GameState): Promise<void> {
  if (state.source.kind !== 'daily') return;
  await storage.set(KEY_DAILY_GAME, serializeGameState(state));
}

export async function loadDailyGameState(
  storage: StorageAdapter,
  expectedDateKey?: string,
): Promise<GameState | null> {
  const raw = await storage.get<unknown>(KEY_DAILY_GAME);
  const state = deserializeGameState(raw);
  if (!state || state.source.kind !== 'daily') return null;
  if (expectedDateKey && state.source.dateKey !== expectedDateKey) return null;
  return state;
}

export async function clearDailyGameState(storage: StorageAdapter): Promise<void> {
  await storage.remove(KEY_DAILY_GAME);
}

export async function saveSettings(storage: StorageAdapter, settings: GameSettings): Promise<void> {
  await storage.set(KEY_SETTINGS, settings);
}

export async function loadSettings(storage: StorageAdapter): Promise<GameSettings> {
  const raw = await storage.get<unknown>(KEY_SETTINGS);
  return parseGameSettings(raw) ?? DEFAULT_SETTINGS;
}

export async function saveStats(storage: StorageAdapter, stats: PlayerStats): Promise<void> {
  await storage.set(KEY_STATS, stats);
}

/**
 * Reads latest persisted stats, merges idempotently with `stats`, and writes back.
 * Prevents an open tab/sidepanel with stale memory state from overwriting newer synced wins.
 */
export async function saveMergedStats(
  storage: StorageAdapter,
  stats: PlayerStats,
  todayDateKey: string = getLocalDateKey(),
): Promise<PlayerStats> {
  const latestRaw = await storage.get<Partial<PlayerStats>>(KEY_STATS);
  const merged =
    latestRaw && typeof latestRaw === 'object' && !Array.isArray(latestRaw)
      ? mergePlayerStats(normalizePlayerStats(latestRaw, todayDateKey), stats, todayDateKey)
      : normalizePlayerStats(stats, todayDateKey);
  await storage.set(KEY_STATS, merged);
  return merged;
}

export async function loadStats(
  storage: StorageAdapter,
  todayDateKey: string = getLocalDateKey(),
): Promise<PlayerStats> {
  const raw = await storage.get<Partial<PlayerStats>>(KEY_STATS);
  return normalizePlayerStats(raw, todayDateKey);
}

function parseLegacyPlayedV1(raw: Partial<PlayedIndexMap>): PlayedProgress {
  const indices: Record<DifficultyTier, number[]> = {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
  for (const tier of DIFFICULTY_TIERS) {
    if (Array.isArray(raw[tier])) {
      indices[tier] = raw[tier]!.filter(
        (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0,
      );
    }
  }
  return normalizePlayedProgress({
    indices,
    cycles: createEmptyCycles(),
  });
}

export async function savePlayedProgress(
  storage: StorageAdapter,
  progress: PlayedProgress,
): Promise<PlayedProgress> {
  const latest = decodePlayedProgress(await storage.get<unknown>(KEY_PLAYED_V2));
  const merged = latest
    ? mergePlayedProgress(latest, progress)
    : normalizePlayedProgress(progress);
  await storage.set(KEY_PLAYED_V2, serializePlayedV2(merged));
  return merged;
}

export async function loadPlayedProgress(storage: StorageAdapter): Promise<PlayedProgress> {
  const [rawV2, rawV1] = await Promise.all([
    storage.get<unknown>(KEY_PLAYED_V2),
    storage.get<Partial<PlayedIndexMap>>(KEY_PLAYED),
  ]);
  const v2 = decodePlayedProgress(rawV2);

  if (rawV1 && typeof rawV1 === 'object') {
    const v1 = parseLegacyPlayedV1(rawV1);
    const merged = v2 ? mergePlayedProgress(v2, v1) : v1;
    await storage.set(KEY_PLAYED_V2, serializePlayedV2(merged));
    await storage.remove(KEY_PLAYED);
    return merged;
  }

  return v2 ?? createEmptyPlayedProgress();
}

export async function savePlayedMap(storage: StorageAdapter, map: PlayedIndexMap): Promise<void> {
  const latest = decodePlayedProgress(await storage.get<unknown>(KEY_PLAYED_V2));
  const cycles = latest?.cycles ?? createEmptyCycles();
  await savePlayedProgress(storage, { indices: map, cycles });
}

export async function loadPlayedMap(storage: StorageAdapter): Promise<PlayedIndexMap> {
  const progress = await loadPlayedProgress(storage);
  return progress.indices;
}

/**
 * Reads latest persisted 17-clue solved bitset, merges via set union, and writes back.
 */
export async function saveSolvedProgress(
  storage: StorageAdapter,
  progress: SolvedProgress,
): Promise<SolvedProgress> {
  const latest = decodeSolvedProgress(await storage.get<unknown>(KEY_SOLVED_V1));
  const merged = latest
    ? mergeSolvedProgress(latest, progress)
    : normalizeSolvedProgress(progress);
  await storage.set(KEY_SOLVED_V1, serializeSolvedV1(merged));
  return merged;
}

export async function loadSolvedProgress(storage: StorageAdapter): Promise<SolvedProgress> {
  const raw = await storage.get<unknown>(KEY_SOLVED_V1);
  return decodeSolvedProgress(raw) ?? createEmptySolvedProgress();
}

/**
 * Explicitly overwrites solved progress with an empty bitset (used by "重置统计").
 */
export async function resetSolvedProgress(storage: StorageAdapter): Promise<SolvedProgress> {
  const empty = createEmptySolvedProgress();
  await storage.set(KEY_SOLVED_V1, serializeSolvedV1(empty));
  return empty;
}

export async function loadDrillStats(
  storage: StorageAdapter,
  todayDateKey: string = getLocalDateKey(),
): Promise<DrillStats> {
  const raw = await storage.get<unknown>(KEY_DRILL_STATS);
  return normalizeDrillStats(raw, todayDateKey);
}

export async function saveDrillStats(
  storage: StorageAdapter,
  stats: DrillStats,
): Promise<void> {
  await storage.set(KEY_DRILL_STATS, stats);
}
