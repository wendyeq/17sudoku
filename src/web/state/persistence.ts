import { DIFFICULTY_TIERS, GRID_SIZE, gridToString, parsePuzzle } from '../../core/index.ts';
import type { Digit, PackEntry } from '../../core/types.ts';
import { getLocalDateKey } from '../packs/daily.ts';
import type { StorageAdapter } from '../storage/adapter.ts';
import {
  DEFAULT_SETTINGS,
  createEmptyPlayedMap,
  normalizePlayerStats,
  type ErrorCheckMode,
  type GameSettings,
  type GameState,
  type GameStatus,
  type HistorySnapshot,
  type InputMode,
  type PlayedIndexMap,
  type PlayerStats,
  type PuzzleSource,
} from './game-store.ts';

export const KEY_GAME = 'game:v1';
export const KEY_SETTINGS = 'settings:v1';
export const KEY_STATS = 'stats:v1';
export const KEY_PLAYED = 'played:v1';

interface SerializedSnapshot {
  readonly grid: string;
  readonly notes: readonly number[];
  readonly hintCandidates: readonly number[] | null;
  readonly selectedCell: number | null;
}

interface SerializedGameState {
  readonly version: 1;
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

function deserializeSnapshot(raw: SerializedSnapshot): HistorySnapshot | null {
  const grid = parsePuzzle(raw.grid);
  if (!grid || !Array.isArray(raw.notes) || raw.notes.length !== GRID_SIZE) return null;
  const notes = new Uint16Array(raw.notes);
  const hintCandidates =
    Array.isArray(raw.hintCandidates) && raw.hintCandidates.length === GRID_SIZE
      ? new Uint16Array(raw.hintCandidates)
      : null;
  return {
    grid,
    notes,
    hintCandidates,
    selectedCell: raw.selectedCell,
  };
}

export function serializeGameState(state: GameState): SerializedGameState {
  // Keep up to last 200 undo/redo entries in storage to keep localStorage fast & small
  const maxStack = 200;
  return {
    version: 1,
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
  if (!data.source || !data.entry) return null;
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
    source: data.source,
    entry: data.entry,
    puzzle,
    solution,
    grid,
    notes,
    hintCandidates,
    selectedCell: typeof data.selectedCell === 'number' ? data.selectedCell : null,
    activeDigit: data.activeDigit ?? null,
    inputMode: data.inputMode === 'digit-first' ? 'digit-first' : 'cell-first',
    notesMode: Boolean(data.notesMode),
    errorMode: data.errorMode === 'solution' ? 'solution' : 'conflict',
    status: data.status === 'won' ? 'won' : 'playing',
    isPaused: Boolean(data.isPaused) && data.status !== 'won',
    elapsedSec: typeof data.elapsedSec === 'number' && data.elapsedSec >= 0 ? data.elapsedSec : 0,
    mistakes: typeof data.mistakes === 'number' && data.mistakes >= 0 ? data.mistakes : 0,
    hintsUsed: typeof data.hintsUsed === 'number' && data.hintsUsed >= 0 ? data.hintsUsed : 0,
    undoStack,
    redoStack,
    activeHint: null,
    statsRecorded: Boolean(data.statsRecorded),
    startedAt: typeof data.startedAt === 'number' ? data.startedAt : Date.now(),
  };
}

export async function saveGameState(storage: StorageAdapter, state: GameState): Promise<void> {
  await storage.set(KEY_GAME, serializeGameState(state));
}

export async function loadGameState(storage: StorageAdapter): Promise<GameState | null> {
  const raw = await storage.get<unknown>(KEY_GAME);
  return deserializeGameState(raw);
}

export async function saveSettings(storage: StorageAdapter, settings: GameSettings): Promise<void> {
  await storage.set(KEY_SETTINGS, settings);
}

export async function loadSettings(storage: StorageAdapter): Promise<GameSettings> {
  const raw = await storage.get<Partial<GameSettings>>(KEY_SETTINGS);
  if (!raw) return DEFAULT_SETTINGS;
  return {
    theme:
      raw.theme === 'dark' || raw.theme === 'eyecare' || raw.theme === 'light'
        ? raw.theme
        : DEFAULT_SETTINGS.theme,
    inputMode: raw.inputMode === 'digit-first' ? 'digit-first' : 'cell-first',
    errorMode: raw.errorMode === 'solution' ? 'solution' : 'conflict',
  };
}

export async function saveStats(storage: StorageAdapter, stats: PlayerStats): Promise<void> {
  await storage.set(KEY_STATS, stats);
}

export async function loadStats(
  storage: StorageAdapter,
  todayDateKey: string = getLocalDateKey(),
): Promise<PlayerStats> {
  const raw = await storage.get<Partial<PlayerStats>>(KEY_STATS);
  return normalizePlayerStats(raw, todayDateKey);
}

export async function savePlayedMap(storage: StorageAdapter, map: PlayedIndexMap): Promise<void> {
  await storage.set(KEY_PLAYED, map);
}

export async function loadPlayedMap(storage: StorageAdapter): Promise<PlayedIndexMap> {
  const raw = await storage.get<Partial<PlayedIndexMap>>(KEY_PLAYED);
  const base = createEmptyPlayedMap();
  if (!raw) return base;
  for (const tier of DIFFICULTY_TIERS) {
    if (Array.isArray(raw[tier])) {
      base[tier] = raw[tier]!.filter((n): n is number => typeof n === 'number' && Number.isInteger(n));
    }
  }
  return base;
}
