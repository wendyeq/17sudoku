import {
  ALL_CANDIDATES,
  BOX_CELLS,
  BOX_OF,
  COL_CELLS,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  ROW_CELLS,
  ROW_OF,
} from '../../core/constants.ts';
import {
  ANTI_DIAG_CELLS,
  MAIN_DIAG_CELLS,
  ON_ANTI_DIAG,
  ON_MAIN_DIAG,
} from '../../core/variants.ts';
import { resolveGameVariant, type GameState } from '../state/board-state.ts';

const DIAG_UNITS: readonly (readonly [string, readonly number[]])[] = [
  ['diag:0', MAIN_DIAG_CELLS],
  ['diag:1', ANTI_DIAG_CELLS],
];

export interface CompletionPulseOptions {
  readonly includeDigitInConflict: boolean;
}

export interface CompletionPulseResult {
  readonly completedKeys: readonly string[];
  readonly cellDelaysMs: ReadonlyMap<number, number>;
}

const EMPTY_RESULT: CompletionPulseResult = {
  completedKeys: [],
  cellDelaysMs: new Map(),
};

const PULSE_STEP_MS = 24;

function isUnitCompleted(cells: readonly number[], state: GameState): boolean {
  let mask = 0;
  for (const idx of cells) {
    const v = state.grid[idx]!;
    if (v === 0) return false;
    if (state.errorMode === 'solution' && v !== state.solution[idx]) return false;
    const bit = DIGIT_BIT[v]!;
    if ((mask & bit) !== 0) return false;
    mask |= bit;
  }
  return mask === ALL_CANDIDATES;
}

function getCompletedDigitCells(digit: number, state: GameState): number[] | null {
  const isDiag = resolveGameVariant(state) === 'diagonal';
  const cells: number[] = [];
  let rowMask = 0;
  let colMask = 0;
  let boxMask = 0;
  let mainDiagCount = 0;
  let antiDiagCount = 0;

  for (let i = 0; i < GRID_SIZE; i++) {
    if (state.grid[i] !== digit) continue;
    if (state.errorMode === 'solution' && state.solution[i] !== digit) {
      return null;
    }
    const rBit = 1 << ROW_OF[i]!;
    const cBit = 1 << COL_OF[i]!;
    const bBit = 1 << BOX_OF[i]!;
    if ((rowMask & rBit) !== 0 || (colMask & cBit) !== 0 || (boxMask & bBit) !== 0) {
      return null;
    }
    if (isDiag) {
      if (ON_MAIN_DIAG[i] === 1 && ++mainDiagCount > 1) return null;
      if (ON_ANTI_DIAG[i] === 1 && ++antiDiagCount > 1) return null;
    }
    rowMask |= rBit;
    colMask |= cBit;
    boxMask |= bBit;
    cells.push(i);
  }

  return cells.length === 9 ? cells : null;
}

function isSameGameSession(prev: GameState, next: GameState): boolean {
  if (resolveGameVariant(prev) !== resolveGameVariant(next)) return false;
  if (prev.startedAt !== next.startedAt) return false;
  if (prev.source.kind !== next.source.kind) return false;
  if (prev.source.tier !== next.source.tier) return false;
  if (prev.source.puzzleIndex !== next.source.puzzleIndex) return false;
  if (
    prev.source.kind === 'daily' &&
    next.source.kind === 'daily' &&
    prev.source.dateKey !== next.source.dateKey
  ) {
    return false;
  }
  return true;
}

/**
 * Detects newly completed row/col/box units and completed digit groups after a single
 * non-terminal placement in playing state, computing staggered delays from the placed cell.
 *
 * In `conflict` errorMode, only Sudoku rule validity (no duplicates, 1–9 complete) is checked —
 * never comparing against `solution` so hidden answers are never leaked.
 */
export function detectCompletedPulses(
  prev: GameState,
  next: GameState,
  alreadyPulsed: ReadonlySet<string>,
  options: CompletionPulseOptions = { includeDigitInConflict: true },
): CompletionPulseResult {
  if (prev.status !== 'playing' || next.status !== 'playing') return EMPTY_RESULT;
  if (prev.grid === next.grid) return EMPTY_RESULT;
  if (next.undoStack.length <= prev.undoStack.length) return EMPTY_RESULT;
  if (!isSameGameSession(prev, next)) return EMPTY_RESULT;

  let placedCell = -1;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (prev.grid[i] !== next.grid[i]) {
      if (placedCell !== -1) return EMPTY_RESULT; // more than one cell changed
      placedCell = i;
    }
  }

  if (placedCell === -1) return EMPTY_RESULT;
  const digit = next.grid[placedCell]!;
  if (digit === 0) return EMPTY_RESULT;

  const row = ROW_OF[placedCell]!;
  const col = COL_OF[placedCell]!;
  const box = BOX_OF[placedCell]!;

  const completedKeys: string[] = [];
  const pulsedCells = new Set<number>();

  const rowKey = `row:${row}`;
  if (
    !alreadyPulsed.has(rowKey) &&
    isUnitCompleted(ROW_CELLS[row]!, next) &&
    !isUnitCompleted(ROW_CELLS[row]!, prev)
  ) {
    completedKeys.push(rowKey);
    for (const idx of ROW_CELLS[row]!) pulsedCells.add(idx);
  }

  const colKey = `col:${col}`;
  if (
    !alreadyPulsed.has(colKey) &&
    isUnitCompleted(COL_CELLS[col]!, next) &&
    !isUnitCompleted(COL_CELLS[col]!, prev)
  ) {
    completedKeys.push(colKey);
    for (const idx of COL_CELLS[col]!) pulsedCells.add(idx);
  }

  const boxKey = `box:${box}`;
  if (
    !alreadyPulsed.has(boxKey) &&
    isUnitCompleted(BOX_CELLS[box]!, next) &&
    !isUnitCompleted(BOX_CELLS[box]!, prev)
  ) {
    completedKeys.push(boxKey);
    for (const idx of BOX_CELLS[box]!) pulsedCells.add(idx);
  }

  if (resolveGameVariant(next) === 'diagonal') {
    for (const [key, cells] of DIAG_UNITS) {
      if (
        !alreadyPulsed.has(key) &&
        isUnitCompleted(cells, next) &&
        !isUnitCompleted(cells, prev)
      ) {
        completedKeys.push(key);
        for (const idx of cells) pulsedCells.add(idx);
      }
    }
  }

  const allowDigitPulse = next.errorMode === 'solution' || options.includeDigitInConflict;
  const digitKey = `digit:${digit}`;
  if (allowDigitPulse && !alreadyPulsed.has(digitKey)) {
    const nextDigitCells = getCompletedDigitCells(digit, next);
    if (nextDigitCells && !getCompletedDigitCells(digit, prev)) {
      completedKeys.push(digitKey);
      for (const idx of nextDigitCells) pulsedCells.add(idx);
    }
  }

  if (completedKeys.length === 0) return EMPTY_RESULT;

  const cellDelaysMs = new Map<number, number>();
  for (const idx of pulsedCells) {
    const dist = Math.abs(ROW_OF[idx]! - row) + Math.abs(COL_OF[idx]! - col);
    cellDelaysMs.set(idx, dist * PULSE_STEP_MS);
  }

  return { completedKeys, cellDelaysMs };
}
