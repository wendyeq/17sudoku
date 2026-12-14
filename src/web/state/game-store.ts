import {
  ALL_CANDIDATES,
  BOX_OF,
  COL_OF,
  DIFFICULTY_TIERS,
  DIGIT_BIT,
  DIGITS,
  GRID_SIZE,
  PEERS,
  ROW_OF,
  findBoardConflicts,
  findContradictionChain,
  getNextHumanHint,
  getNextPlacementChain,
  humanSolve,
  isValidSolution,
  parsePuzzle,
  solveFirstSolution,
} from '../../core/index.ts';
import type {
  ContradictionChain,
  DifficultyTier,
  Digit,
  HumanHintResult,
  PackEntry,
  PlacementChainResult,
} from '../../core/types.ts';
import { getLocalDateKey, getPreviousDateKey, isValidDateKey } from '../packs/daily.ts';

export type InputMode = 'cell-first' | 'digit-first';
export type ErrorCheckMode = 'conflict' | 'solution';
export type HintStyle = 'chain' | 'classic';
export type ResolvedTheme = 'eyecare' | 'dark' | 'light';
export type ThemeMode = 'auto' | ResolvedTheme;
export type GameStatus = 'playing' | 'won';

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'auto' || value === 'eyecare' || value === 'dark' || value === 'light';
}

export function resolveTheme(theme: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (theme === 'auto') {
    return systemPrefersDark ? 'dark' : 'eyecare';
  }
  return theme;
}

export type PuzzleSource =
  | {
      readonly kind: 'pack';
      readonly tier: DifficultyTier;
      readonly puzzleIndex: number;
    }
  | {
      readonly kind: 'daily';
      readonly tier: DifficultyTier;
      readonly puzzleIndex: number;
      readonly dateKey: string;
    };

export interface HistorySnapshot {
  readonly grid: Uint8Array;
  readonly notes: Uint16Array;
  readonly hintCandidates: Uint16Array | null;
  readonly selectedCell: number | null;
}

export type ActiveHint =
  | {
      readonly mode: 'step';
      readonly result: HumanHintResult;
    }
  | {
      readonly mode: 'placement';
      readonly result: PlacementChainResult;
    }
  | {
      readonly mode: 'chain';
      readonly chain: ContradictionChain;
      /** 0 = assume start, 1..depth = forced steps, depth+1 = contradiction, depth+2 = proven placement */
      readonly stepIndex: number;
    }
  | {
      readonly mode: 'wrong-entries';
      readonly wrongCells: readonly number[];
    };

export interface GameSettings {
  readonly theme: ThemeMode;
  readonly inputMode: InputMode;
  readonly errorMode: ErrorCheckMode;
  readonly hintStyle?: HintStyle;
  readonly highlightBivalue?: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  theme: 'auto',
  inputMode: 'cell-first',
  errorMode: 'conflict',
};

export function resolveHintStyle(settings: GameSettings): HintStyle {
  return settings.hintStyle === 'classic' ? 'classic' : 'chain';
}

export function resolveHighlightBivalue(settings: GameSettings): boolean {
  return Boolean(settings.highlightBivalue);
}

export function parseGameSettings(raw: unknown): GameSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<GameSettings>;
  const hasAnyValidField =
    isThemeMode(obj.theme) ||
    obj.inputMode === 'cell-first' ||
    obj.inputMode === 'digit-first' ||
    obj.errorMode === 'conflict' ||
    obj.errorMode === 'solution' ||
    obj.hintStyle === 'chain' ||
    obj.hintStyle === 'classic' ||
    typeof obj.highlightBivalue === 'boolean';
  if (!hasAnyValidField) return null;
  const parsed: {
    theme: ThemeMode;
    inputMode: InputMode;
    errorMode: ErrorCheckMode;
    hintStyle?: HintStyle;
    highlightBivalue?: boolean;
  } = {
    theme: isThemeMode(obj.theme) ? obj.theme : DEFAULT_SETTINGS.theme,
    inputMode: obj.inputMode === 'digit-first' ? 'digit-first' : 'cell-first',
    errorMode: obj.errorMode === 'solution' ? 'solution' : 'conflict',
  };
  if (obj.hintStyle === 'chain' || obj.hintStyle === 'classic') {
    parsed.hintStyle = obj.hintStyle;
  }
  if (typeof obj.highlightBivalue === 'boolean') {
    parsed.highlightBivalue = obj.highlightBivalue;
  }
  return parsed;
}

export function areSettingsEqual(a: GameSettings, b: GameSettings): boolean {
  return (
    a.theme === b.theme &&
    a.inputMode === b.inputMode &&
    a.errorMode === b.errorMode &&
    resolveHintStyle(a) === resolveHintStyle(b) &&
    resolveHighlightBivalue(a) === resolveHighlightBivalue(b)
  );
}

export interface GameState {
  readonly source: PuzzleSource;
  readonly entry: PackEntry;
  readonly puzzle: Uint8Array;
  readonly solution: Uint8Array;
  readonly grid: Uint8Array;
  readonly notes: Uint16Array;
  /**
   * Controlled logical candidate state fed into getNextHumanHint / getNextPlacementChain.
   * Never mutated during hint preview; updated only when applying a hint step.
   */
  readonly hintCandidates: Uint16Array | null;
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
  readonly undoStack: readonly HistorySnapshot[];
  readonly redoStack: readonly HistorySnapshot[];
  readonly activeHint: ActiveHint | null;
  readonly statsRecorded: boolean;
  readonly startedAt: number;
}

export interface TierStats {
  readonly completedCount: number;
  readonly bestTimeSec: number | null;
  readonly totalTimeSec: number;
  readonly mistakeFreeCount: number;
  readonly noHintCount: number;
}

export interface DailyStats {
  readonly completedDates: readonly string[];
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly totalCompleted: number;
}

export interface PlayerStats {
  readonly tiers: Record<DifficultyTier, TierStats>;
  readonly daily: DailyStats;
}

export type PlayedIndexMap = Record<DifficultyTier, readonly number[]>;

export function createEmptyTierStats(): TierStats {
  return {
    completedCount: 0,
    bestTimeSec: null,
    totalTimeSec: 0,
    mistakeFreeCount: 0,
    noHintCount: 0,
  };
}

export function createEmptyPlayerStats(): PlayerStats {
  return {
    tiers: {
      easy: createEmptyTierStats(),
      medium: createEmptyTierStats(),
      hard: createEmptyTierStats(),
      clue17: createEmptyTierStats(),
    },
    daily: {
      completedDates: [],
      currentStreak: 0,
      bestStreak: 0,
      totalCompleted: 0,
    },
  };
}

export function createEmptyPlayedMap(): PlayedIndexMap {
  return {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
}

/**
 * Computes the solved final grid at game start:
 * - L-flagged puzzles use humanSolve({ recordSteps: false }) (< 0.1 ms)
 * - G-flagged puzzles (or fallback) use solveFirstSolution
 */
export function computeSolution(entry: PackEntry): Uint8Array {
  if (entry.flag === 'L') {
    const res = humanSolve(entry.puzzle, { recordSteps: false });
    if (res.solved) {
      return new Uint8Array(res.finalGrid);
    }
  }
  const solStr = solveFirstSolution(entry.puzzle);
  if (!solStr) {
    throw new Error('Puzzle has no valid solution');
  }
  const parsed = parsePuzzle(solStr);
  if (!parsed) {
    throw new Error('Invalid solution grid');
  }
  return parsed;
}

/**
 * Computes legal 9-bit candidate masks for all empty cells based solely on current grid placements.
 */
export function computeLegalCandidates(grid: Uint8Array): Uint16Array {
  const rowUsed = new Uint16Array(9);
  const colUsed = new Uint16Array(9);
  const boxUsed = new Uint16Array(9);

  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v === 0) continue;
    const bit = DIGIT_BIT[v]!;
    rowUsed[ROW_OF[i]!]! |= bit;
    colUsed[COL_OF[i]!]! |= bit;
    boxUsed[BOX_OF[i]!]! |= bit;
  }

  const notes = new Uint16Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      notes[i] =
        ALL_CANDIDATES &
        ~(rowUsed[ROW_OF[i]!]! | colUsed[COL_OF[i]!]! | boxUsed[BOX_OF[i]!]!);
    }
  }
  return notes;
}

export interface CreateGameOptions {
  readonly settings?: Partial<GameSettings>;
  readonly startedAt?: number;
}

export function createGameState(
  entry: PackEntry,
  source: PuzzleSource,
  options: CreateGameOptions = {},
): GameState {
  const puzzle = parsePuzzle(entry.puzzle);
  if (!puzzle) {
    throw new Error('Invalid puzzle string');
  }
  const solution = computeSolution(entry);
  const settings = { ...DEFAULT_SETTINGS, ...options.settings };

  // Pre-select the first empty cell for immediate keyboard ergonomics
  let firstEmpty: number | null = null;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (puzzle[i] === 0) {
      firstEmpty = i;
      break;
    }
  }

  return {
    source,
    entry,
    puzzle,
    solution,
    grid: new Uint8Array(puzzle),
    notes: new Uint16Array(GRID_SIZE),
    hintCandidates: null,
    selectedCell: firstEmpty,
    activeDigit: null,
    inputMode: settings.inputMode,
    notesMode: false,
    errorMode: settings.errorMode,
    status: 'playing',
    isPaused: false,
    elapsedSec: 0,
    mistakes: 0,
    hintsUsed: 0,
    undoStack: [],
    redoStack: [],
    activeHint: null,
    statsRecorded: false,
    startedAt: options.startedAt ?? Date.now(),
  };
}

function captureSnapshot(state: GameState): HistorySnapshot {
  return {
    grid: new Uint8Array(state.grid),
    notes: new Uint16Array(state.notes),
    hintCandidates: state.hintCandidates ? new Uint16Array(state.hintCandidates) : null,
    selectedCell: state.selectedCell,
  };
}

function checkSolved(grid: Uint8Array, solution: Uint8Array): boolean {
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] !== solution[i]) {
      return isValidSolution(grid);
    }
  }
  return true;
}

function clearPeerNotes(notes: Uint16Array, cell: number, digit: Digit): void {
  const clearBit = ~DIGIT_BIT[digit]!;
  const peers = PEERS[cell]!;
  for (let k = 0; k < 20; k++) {
    notes[peers[k]!]! &= clearBit;
  }
}

export function setInputMode(state: GameState, inputMode: InputMode): GameState {
  if (state.inputMode === inputMode) return state;
  return {
    ...state,
    inputMode,
    activeDigit: inputMode === 'cell-first' ? null : state.activeDigit,
  };
}

export function setErrorMode(state: GameState, errorMode: ErrorCheckMode): GameState {
  if (state.errorMode === errorMode) return state;
  return { ...state, errorMode };
}

export function toggleNotesMode(state: GameState, force?: boolean): GameState {
  const next = force ?? !state.notesMode;
  if (state.notesMode === next) return state;
  return { ...state, notesMode: next };
}

export function setPaused(state: GameState, paused: boolean): GameState {
  if (state.status !== 'playing') return state;
  if (state.isPaused === paused) return state;
  return { ...state, isPaused: paused };
}

export function tickTimer(state: GameState, deltaSec = 1): GameState {
  if (state.status !== 'playing' || state.isPaused || deltaSec <= 0) return state;
  return { ...state, elapsedSec: state.elapsedSec + deltaSec };
}

export function setSelectedCell(state: GameState, cell: number | null): GameState {
  if (cell !== null && (cell < 0 || cell >= GRID_SIZE)) return state;
  if (state.selectedCell === cell) return state;
  return { ...state, selectedCell: cell };
}

export function setActiveDigit(state: GameState, digit: Digit | null): GameState {
  if (state.activeDigit === digit) return state;
  return { ...state, activeDigit: digit };
}

export function placeDigit(state: GameState, cell: number, digit: Digit): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.puzzle[cell] !== 0) return state; // immutable given
  if (state.grid[cell] === digit) return state;

  const snapshot = captureSnapshot(state);
  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);

  nextGrid[cell] = digit;
  nextNotes[cell] = 0;
  clearPeerNotes(nextNotes, cell, digit);

  const isWrong = digit !== state.solution[cell];
  const won = checkSolved(nextGrid, state.solution);

  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    hintCandidates: null, // manual board mutation invalidates cached logical eliminations
    selectedCell: won ? null : cell,
    activeDigit: won ? null : state.activeDigit,
    status: won ? 'won' : 'playing',
    isPaused: won ? false : state.isPaused,
    mistakes: isWrong ? state.mistakes + 1 : state.mistakes,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
    activeHint: null,
  };
}

export function eraseCell(state: GameState, cell: number): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.puzzle[cell] !== 0) return state;
  if (state.grid[cell] === 0 && state.notes[cell] === 0) return state;

  const snapshot = captureSnapshot(state);
  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);

  const gridChanged = nextGrid[cell] !== 0;
  nextGrid[cell] = 0;
  nextNotes[cell] = 0;

  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    hintCandidates: gridChanged ? null : state.hintCandidates,
    selectedCell: cell,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
    activeHint: gridChanged ? null : state.activeHint,
  };
}

export function toggleNote(state: GameState, cell: number, digit: Digit): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.puzzle[cell] !== 0 || state.grid[cell] !== 0) return state;

  const snapshot = captureSnapshot(state);
  const nextNotes = new Uint16Array(state.notes);
  nextNotes[cell] = nextNotes[cell]! ^ DIGIT_BIT[digit]!;

  return {
    ...state,
    notes: nextNotes,
    selectedCell: cell,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
  };
}

export function hasAnyNotes(notes: Uint16Array): boolean {
  for (let i = 0; i < notes.length; i++) {
    if (notes[i] !== 0) return true;
  }
  return false;
}

export function fillLegalNotes(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  const legal = computeLegalCandidates(state.grid);
  let changed = false;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (state.notes[i] !== legal[i]) {
      changed = true;
      break;
    }
  }
  if (!changed) return state;

  const snapshot = captureSnapshot(state);
  return {
    ...state,
    notes: legal,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
  };
}

export function clearAllNotes(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (!hasAnyNotes(state.notes)) return state;

  const snapshot = captureSnapshot(state);
  return {
    ...state,
    notes: new Uint16Array(GRID_SIZE),
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
  };
}

export function toggleAllNotes(state: GameState): GameState {
  return hasAnyNotes(state.notes) ? clearAllNotes(state) : fillLegalNotes(state);
}

/**
 * Dual-mode cell tap handler:
 * - cell-first: selects the cell
 * - digit-first: selects cell, and if activeDigit is locked on an editable cell,
 *   toggles note (in notesMode) or places/erases activeDigit immediately
 */
export function tapCell(state: GameState, cell: number): GameState {
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.isPaused) return state;

  if (state.status !== 'playing') {
    const nextCell = state.selectedCell === cell ? null : cell;
    if (state.selectedCell === nextCell && state.activeDigit === null) return state;
    return {
      ...state,
      selectedCell: nextCell,
      activeDigit: null,
    };
  }

  const selectedState = setSelectedCell(state, cell);

  if (state.inputMode === 'digit-first' && state.activeDigit !== null) {
    if (state.puzzle[cell] !== 0) {
      return selectedState;
    }
    if (state.notesMode) {
      return toggleNote(selectedState, cell, state.activeDigit);
    }
    if (state.grid[cell] === state.activeDigit) {
      return eraseCell(selectedState, cell);
    }
    return placeDigit(selectedState, cell, state.activeDigit);
  }

  return selectedState;
}

/**
 * Dual-mode keypad/keyboard digit handler:
 * - digit-first: locks (or toggles off) activeDigit
 * - cell-first: applies digit (or note) to selectedCell
 */
export function pressDigit(state: GameState, digit: Digit): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;

  if (state.inputMode === 'digit-first') {
    return setActiveDigit(state, state.activeDigit === digit ? null : digit);
  }

  if (state.selectedCell === null) return state;
  if (state.notesMode) {
    return toggleNote(state, state.selectedCell, digit);
  }
  return placeDigit(state, state.selectedCell, digit);
}

export function undo(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (state.undoStack.length === 0) return state;

  const prev = state.undoStack[state.undoStack.length - 1]!;
  const current = captureSnapshot(state);

  return {
    ...state,
    grid: new Uint8Array(prev.grid),
    notes: new Uint16Array(prev.notes),
    hintCandidates: prev.hintCandidates ? new Uint16Array(prev.hintCandidates) : null,
    selectedCell: prev.selectedCell,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack, current],
    activeHint: null,
  };
}

export function redo(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  if (state.redoStack.length === 0) return state;

  const next = state.redoStack[state.redoStack.length - 1]!;
  const current = captureSnapshot(state);

  return {
    ...state,
    grid: new Uint8Array(next.grid),
    notes: new Uint16Array(next.notes),
    hintCandidates: next.hintCandidates ? new Uint16Array(next.hintCandidates) : null,
    selectedCell: next.selectedCell,
    undoStack: [...state.undoStack, current],
    redoStack: state.redoStack.slice(0, -1),
    activeHint: null,
  };
}

function findWrongUserCells(state: GameState): number[] {
  const wrongCells: number[] = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    if (state.puzzle[i] === 0 && state.grid[i] !== 0 && state.grid[i] !== state.solution[i]) {
      wrongCells.push(i);
    }
  }
  return wrongCells;
}

/**
 * Previews the next single human logical step using controlled hintCandidates.
 * When `hintStyle === 'chain'` and the board has no direct L1–L2 single,
 * prefers a short (<= 5 steps) bivalue contradiction chain over Wing/Fish/Subset jargon,
 * gracefully falling back to L1–L10 when no short chain exists.
 * Strictly read-only on grid, notes, and hintCandidates until applyActiveHint is invoked.
 */
export function requestStepHint(state: GameState, hintStyle: HintStyle = 'classic'): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  const result = getNextHumanHint(state.grid, state.hintCandidates ?? undefined);
  if (
    result.status === 'conflict' ||
    result.status === 'contradiction' ||
    result.status === 'solved'
  ) {
    return {
      ...state,
      activeHint: { mode: 'step', result },
    };
  }
  const wrongCells = findWrongUserCells(state);
  if (wrongCells.length > 0) {
    return {
      ...state,
      activeHint: { mode: 'wrong-entries', wrongCells },
    };
  }

  if (
    hintStyle === 'chain' &&
    (result.status === 'stuck' || (result.status === 'step' && result.step.level >= 3))
  ) {
    const chain = findContradictionChain(state.grid, {
      initialCandidates: state.hintCandidates ?? undefined,
      minDepth: 1,
      maxDepth: 5,
    });
    if (chain && state.solution[chain.startCell] === chain.provenDigit) {
      return {
        ...state,
        activeHint: {
          mode: 'chain',
          chain,
          stepIndex: chain.steps.length + 1,
        },
      };
    }
  }

  return {
    ...state,
    activeHint: { mode: 'step', result },
  };
}

export function setActiveChainStep(state: GameState, stepIndex: number): GameState {
  if (!state.activeHint || state.activeHint.mode !== 'chain') return state;
  const maxIdx = state.activeHint.chain.steps.length + 1;
  const clamped = Math.max(0, Math.min(maxIdx, stepIndex));
  if (clamped === state.activeHint.stepIndex) return state;
  return {
    ...state,
    activeHint: {
      ...state.activeHint,
      stepIndex: clamped,
    },
  };
}

export function stepActiveChainHint(state: GameState, delta: number): GameState {
  if (!state.activeHint || state.activeHint.mode !== 'chain') return state;
  return setActiveChainStep(state, state.activeHint.stepIndex + delta);
}

/**
 * Previews a placement chain via getNextPlacementChain.
 * Strictly read-only on grid, notes, and hintCandidates during preview!
 */
export function requestPlacementHint(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  const result = getNextPlacementChain(state.grid, state.hintCandidates ?? undefined);
  if (
    result.status === 'conflict' ||
    result.status === 'contradiction' ||
    result.status === 'solved'
  ) {
    return {
      ...state,
      activeHint: { mode: 'placement', result },
    };
  }
  const wrongCells = findWrongUserCells(state);
  if (wrongCells.length > 0) {
    return {
      ...state,
      activeHint: { mode: 'wrong-entries', wrongCells },
    };
  }
  return {
    ...state,
    activeHint: { mode: 'placement', result },
  };
}

export function dismissHint(state: GameState): GameState {
  if (state.activeHint === null) return state;
  return { ...state, activeHint: null };
}

/**
 * Applies the currently previewed hint step or placement chain, updating
 * grid, notes, and controlled hintCandidates atomically as an undoable move.
 */
export function applyActiveHint(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused || !state.activeHint) return state;

  const { activeHint } = state;
  if (activeHint.mode === 'wrong-entries') return state;

  if (activeHint.mode === 'chain') {
    const { startCell, provenDigit } = activeHint.chain;
    if (state.puzzle[startCell] !== 0 || state.grid[startCell] !== 0) return state;

    const snapshot = captureSnapshot(state);
    const nextGrid = new Uint8Array(state.grid);
    const nextNotes = new Uint16Array(state.notes);

    nextGrid[startCell] = provenDigit;
    nextNotes[startCell] = 0;
    clearPeerNotes(nextNotes, startCell, provenDigit);

    const won = checkSolved(nextGrid, state.solution);
    return {
      ...state,
      grid: nextGrid,
      notes: nextNotes,
      hintCandidates: null,
      selectedCell: won ? null : startCell,
      activeDigit: won ? null : state.activeDigit,
      status: won ? 'won' : 'playing',
      isPaused: won ? false : state.isPaused,
      hintsUsed: state.hintsUsed + 1,
      undoStack: [...state.undoStack, snapshot],
      redoStack: [],
      activeHint: null,
    };
  }

  if (activeHint.mode === 'step') {
    const res = activeHint.result;
    if (res.status !== 'step') return state;

    const snapshot = captureSnapshot(state);
    const nextGrid = new Uint8Array(state.grid);
    const nextNotes = new Uint16Array(state.notes);
    let nextSelected = state.selectedCell;

    for (const placement of res.step.placements) {
      nextGrid[placement.cell] = placement.digit;
      nextNotes[placement.cell] = 0;
      clearPeerNotes(nextNotes, placement.cell, placement.digit);
      nextSelected = placement.cell;
    }

    for (const elim of res.step.eliminations) {
      if (nextGrid[elim.cell] !== 0) continue;
      let elimMask = 0;
      for (const d of elim.digits) elimMask |= DIGIT_BIT[d]!;
      if (nextNotes[elim.cell] === 0) {
        // Show post-elimination candidate mask on affected cells when user had no notes there yet
        nextNotes[elim.cell] = res.candidates[elim.cell]!;
      } else {
        nextNotes[elim.cell] = nextNotes[elim.cell]! & ~elimMask;
      }
      if (nextSelected === null) nextSelected = elim.cell;
    }

    const won = checkSolved(nextGrid, state.solution);
    return {
      ...state,
      grid: nextGrid,
      notes: nextNotes,
      hintCandidates: new Uint16Array(res.candidates),
      selectedCell: won ? null : nextSelected,
      activeDigit: won ? null : state.activeDigit,
      status: won ? 'won' : 'playing',
      isPaused: won ? false : state.isPaused,
      hintsUsed: state.hintsUsed + 1,
      undoStack: [...state.undoStack, snapshot],
      redoStack: [],
      activeHint: null,
    };
  }

  // Placement chain mode
  const res = activeHint.result;
  if (res.status !== 'placement') return state;

  const snapshot = captureSnapshot(state);
  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);

  // Sync eliminations from intermediate steps onto existing user notes
  for (const elimStep of res.eliminationSteps) {
    for (const elim of elimStep.eliminations) {
      if (nextNotes[elim.cell] !== 0) {
        let elimMask = 0;
        for (const d of elim.digits) elimMask |= DIGIT_BIT[d]!;
        nextNotes[elim.cell] = nextNotes[elim.cell]! & ~elimMask;
      }
    }
  }

  const { cell, digit } = res.placement;
  nextGrid[cell] = digit;
  nextNotes[cell] = 0;
  clearPeerNotes(nextNotes, cell, digit);

  const won = checkSolved(nextGrid, state.solution);
  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    hintCandidates: new Uint16Array(res.candidates),
    selectedCell: won ? null : cell,
    activeDigit: won ? null : state.activeDigit,
    status: won ? 'won' : 'playing',
    isPaused: won ? false : state.isPaused,
    hintsUsed: state.hintsUsed + 1,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
    activeHint: null,
  };
}

/**
 * Fallback reveal for G-flagged puzzles when L1-L10 human logic returns 'stuck'.
 */
export function applySolutionFallbackHint(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;

  let targetCell: number | null = null;
  if (
    state.activeHint &&
    state.activeHint.mode !== 'wrong-entries' &&
    state.activeHint.mode !== 'chain' &&
    state.activeHint.result.status === 'stuck' &&
    state.activeHint.result.bottleneckCells.length > 0
  ) {
    targetCell = state.activeHint.result.bottleneckCells[0]!;
  } else if (state.selectedCell !== null && state.grid[state.selectedCell] === 0) {
    targetCell = state.selectedCell;
  } else {
    for (let i = 0; i < GRID_SIZE; i++) {
      if (state.grid[i] === 0) {
        targetCell = i;
        break;
      }
    }
  }
  if (targetCell === null) return state;

  const digit = state.solution[targetCell] as Digit;
  const snapshot = captureSnapshot(state);
  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);

  nextGrid[targetCell] = digit;
  nextNotes[targetCell] = 0;
  clearPeerNotes(nextNotes, targetCell, digit);

  const won = checkSolved(nextGrid, state.solution);
  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    hintCandidates: null,
    selectedCell: won ? null : targetCell,
    activeDigit: won ? null : state.activeDigit,
    status: won ? 'won' : 'playing',
    isPaused: won ? false : state.isPaused,
    hintsUsed: state.hintsUsed + 1,
    undoStack: [...state.undoStack, snapshot],
    redoStack: [],
    activeHint: null,
  };
}

export function restartGame(state: GameState): GameState {
  const fresh = createGameState(state.entry, state.source, {
    settings: {
      inputMode: state.inputMode,
      errorMode: state.errorMode,
    },
  });
  return {
    ...fresh,
    statsRecorded: state.statsRecorded,
  };
}

/**
 * Computes currently highlighted error cells according to errorMode:
 * - 'conflict': duplicate digits in any row/col/box
 * - 'solution': user-entered digits disagreeing with precomputed solution
 */
export function getErrorCells(state: GameState): Set<number> {
  if (state.errorMode === 'conflict') {
    return new Set(findBoardConflicts(state.grid));
  }
  const errors = new Set<number>();
  for (let i = 0; i < GRID_SIZE; i++) {
    if (state.puzzle[i] === 0 && state.grid[i] !== 0 && state.grid[i] !== state.solution[i]) {
      errors.add(i);
    }
  }
  return errors;
}

/**
 * Returns remaining count (0..9) needed for each digit 1..9 on the current grid.
 */
export function getRemainingDigitCounts(grid: Uint8Array): Record<Digit, number> {
  const placed = new Uint8Array(10);
  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v >= 1 && v <= 9) {
      placed[v]!++;
    }
  }
  const out = {} as Record<Digit, number>;
  for (const d of DIGITS) {
    out[d] = Math.max(0, 9 - placed[d]!);
  }
  return out;
}

/**
 * Recomputes daily streak metrics from sorted unique YYYY-MM-DD completed dates.
 */
export function computeDailyStreaks(
  completedDates: readonly string[],
  referenceTodayKey?: string,
): { readonly currentStreak: number; readonly bestStreak: number } {
  const unique = Array.from(new Set(completedDates)).sort();
  if (unique.length === 0) {
    return { currentStreak: 0, bestStreak: 0 };
  }

  let bestStreak = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i++) {
    const prevExpected = getPreviousDateKey(unique[i]!);
    if (prevExpected === unique[i - 1]) {
      run++;
      if (run > bestStreak) bestStreak = run;
    } else {
      run = 1;
    }
  }

  const dateSet = new Set(unique);
  const latest = referenceTodayKey ?? unique[unique.length - 1]!;
  let cursor = dateSet.has(latest) ? latest : getPreviousDateKey(latest);
  let currentStreak = 0;
  while (dateSet.has(cursor)) {
    currentStreak++;
    cursor = getPreviousDateKey(cursor);
  }

  return { currentStreak, bestStreak };
}

export function recordGameWin(
  stats: PlayerStats,
  state: GameState,
  todayDateKey?: string,
): { readonly stats: PlayerStats; readonly isNewBest: boolean } {
  if (
    state.source.kind === 'daily' &&
    stats.daily.completedDates.includes(state.source.dateKey)
  ) {
    return { stats, isNewBest: false };
  }

  const tier = state.source.tier;
  const prevTier = stats.tiers[tier];
  const isNewBest = prevTier.bestTimeSec === null || state.elapsedSec < prevTier.bestTimeSec;

  const nextTier: TierStats = {
    completedCount: prevTier.completedCount + 1,
    bestTimeSec: isNewBest ? state.elapsedSec : prevTier.bestTimeSec,
    totalTimeSec: prevTier.totalTimeSec + state.elapsedSec,
    mistakeFreeCount: prevTier.mistakeFreeCount + (state.mistakes === 0 ? 1 : 0),
    noHintCount: prevTier.noHintCount + (state.hintsUsed === 0 ? 1 : 0),
  };

  let nextDaily = stats.daily;
  if (state.source.kind === 'daily') {
    const dateKey = state.source.dateKey;
    const nextDates = [...stats.daily.completedDates, dateKey].sort();
    const streaks = computeDailyStreaks(nextDates, todayDateKey ?? dateKey);
    nextDaily = {
      completedDates: nextDates,
      currentStreak: streaks.currentStreak,
      bestStreak: Math.max(stats.daily.bestStreak, streaks.bestStreak),
      totalCompleted: nextDates.length,
    };
  }

  return {
    stats: {
      tiers: {
        ...stats.tiers,
        [tier]: nextTier,
      },
      daily: nextDaily,
    },
    isNewBest,
  };
}

/**
 * Picks the next unplayed puzzle index within [0, totalCount) without duplicates,
 * wrapping around cleanly once all puzzles in the tier have been played.
 */
export function pickNextUnplayedIndex(
  totalCount: number,
  played: readonly number[],
  excludeIndex?: number,
): { readonly index: number; readonly nextPlayed: readonly number[]; readonly wrapped: boolean } {
  if (totalCount <= 0) {
    throw new Error('totalCount must be > 0');
  }
  const playedSet = new Set(
    played.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < totalCount),
  );
  let wrapped = false;
  if (playedSet.size >= totalCount) {
    playedSet.clear();
    wrapped = true;
  }

  let chosen = -1;
  for (let i = 0; i < totalCount; i++) {
    if (!playedSet.has(i) && i !== excludeIndex) {
      chosen = i;
      break;
    }
  }
  if (chosen === -1) {
    chosen = excludeIndex !== undefined && totalCount > 1 ? (excludeIndex + 1) % totalCount : 0;
  }

  const nextPlayed = Array.from(new Set([...playedSet, chosen]));
  return { index: chosen, nextPlayed, wrapped };
}

function toNonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

export function normalizePlayerStats(
  raw: Partial<PlayerStats> | null,
  todayDateKey: string = getLocalDateKey(),
): PlayerStats {
  const base = createEmptyPlayerStats();
  if (!raw || typeof raw !== 'object') return base;
  const tiers = { ...base.tiers };
  if (raw.tiers && typeof raw.tiers === 'object') {
    for (const t of DIFFICULTY_TIERS) {
      const item = raw.tiers[t];
      if (item && typeof item === 'object') {
        const completedCount = toNonNegInt(item.completedCount);
        const bestTime =
          completedCount > 0 &&
          typeof item.bestTimeSec === 'number' &&
          Number.isFinite(item.bestTimeSec) &&
          item.bestTimeSec >= 0
            ? Math.floor(item.bestTimeSec)
            : null;
        tiers[t] = {
          completedCount,
          bestTimeSec: bestTime,
          totalTimeSec: completedCount === 0 ? 0 : toNonNegInt(item.totalTimeSec),
          mistakeFreeCount: Math.min(toNonNegInt(item.mistakeFreeCount), completedCount),
          noHintCount: Math.min(toNonNegInt(item.noHintCount), completedCount),
        };
      }
    }
  }
  const completedDates = Array.isArray(raw.daily?.completedDates)
    ? Array.from(new Set(raw.daily.completedDates.filter(isValidDateKey))).sort()
    : [];
  const safeTodayKey = isValidDateKey(todayDateKey) ? todayDateKey : getLocalDateKey();
  const streaks = computeDailyStreaks(completedDates, safeTodayKey);
  return {
    tiers,
    daily: {
      completedDates,
      currentStreak: streaks.currentStreak,
      bestStreak: Math.max(toNonNegInt(raw.daily?.bestStreak), streaks.bestStreak),
      totalCompleted: completedDates.length,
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
 * - Per tier: takes max counters and minimum non-null bestTimeSec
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

export function arePlayerStatsEqual(a: PlayerStats, b: PlayerStats): boolean {
  for (const tier of DIFFICULTY_TIERS) {
    const ta = a.tiers[tier];
    const tb = b.tiers[tier];
    if (
      ta.completedCount !== tb.completedCount ||
      ta.bestTimeSec !== tb.bestTimeSec ||
      ta.totalTimeSec !== tb.totalTimeSec ||
      ta.mistakeFreeCount !== tb.mistakeFreeCount ||
      ta.noHintCount !== tb.noHintCount
    ) {
      return false;
    }
  }
  if (
    a.daily.currentStreak !== b.daily.currentStreak ||
    a.daily.bestStreak !== b.daily.bestStreak ||
    a.daily.totalCompleted !== b.daily.totalCompleted ||
    a.daily.completedDates.length !== b.daily.completedDates.length
  ) {
    return false;
  }
  for (let i = 0; i < a.daily.completedDates.length; i++) {
    if (a.daily.completedDates[i] !== b.daily.completedDates[i]) return false;
  }
  return true;
}
