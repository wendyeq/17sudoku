import { describe, expect, it } from 'vitest';
import { BOX_CELLS, COL_CELLS, ROW_CELLS } from '../src/core/index.ts';
import type { Digit, PackEntry } from '../src/core/types.ts';
import {
  createGameState,
  eraseCell,
  placeDigit,
  setErrorMode,
  undo,
} from '../src/web/state/game-store.ts';
import { detectCompletedPulses } from '../src/web/utils/completion-pulse.ts';

const SAMPLE_ENTRY: PackEntry = {
  puzzle:
    '530070000600195000098000060800060003400803001700020006060000280000419005000080079',
  maxTech: 'NS',
  score: 12,
  flag: 'L',
};

const SOLVED = createGameState(SAMPLE_ENTRY, {
  kind: 'pack',
  tier: 'easy',
  puzzleIndex: 0,
}).solution;

function makeNearlySolvedRow(errorMode: 'solution' | 'conflict') {
  let state = createGameState(
    SAMPLE_ENTRY,
    { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
    { settings: { errorMode } },
  );
  // Fill row 0 except cell 8 (R1C9)
  for (const idx of ROW_CELLS[0]!) {
    if (idx === 8 || state.grid[idx] !== 0) continue;
    state = placeDigit(state, idx, SOLVED[idx] as Digit);
  }
  return state;
}

describe('detectCompletedPulses', () => {
  it('pulses newly completed row with staggered Manhattan-distance delays', () => {
    const prev = makeNearlySolvedRow('solution');
    const next = placeDigit(prev, 8, SOLVED[8] as Digit);

    const res = detectCompletedPulses(prev, next, new Set());
    expect(res.completedKeys).toContain('row:0');
    expect(res.cellDelaysMs.get(8)).toBe(0);
    expect(res.cellDelaysMs.get(7)).toBe(24);
    expect(res.cellDelaysMs.get(0)).toBe(8 * 24);
  });

  it('deduplicates units already pulsed in the same game (undo and refill does not re-pulse)', () => {
    const prev = makeNearlySolvedRow('solution');
    const filled = placeDigit(prev, 8, SOLVED[8] as Digit);
    const pulsed = new Set<string>();

    const first = detectCompletedPulses(prev, filled, pulsed);
    expect(first.completedKeys).toContain('row:0');
    for (const key of first.completedKeys) pulsed.add(key);

    const undone = undo(filled);
    expect(detectCompletedPulses(filled, undone, pulsed).completedKeys).toEqual([]);

    const refilled = placeDigit(undone, 8, SOLVED[8] as Digit);
    expect(detectCompletedPulses(undone, refilled, pulsed).completedKeys).toEqual([]);
  });

  it('does not leak solution in conflict mode: completes when 1-9 unique without checking solution', () => {
    // Construct a row with two swapped digits vs solution (valid 1-9 in row, wrong vs solution)
    // Start from an empty-ish board where row 0 is completely filled with 1..9 in a swapped order
    const base = createGameState(
      SAMPLE_ENTRY,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      { settings: { errorMode: 'conflict' } },
    );
    // In row 0 of SAMPLE_ENTRY: [5, 3, 0, 0, 7, 0, 0, 0, 0], solution is [5,3,4,6,7,8,9,1,2]
    // Swap positions 2 (sol 4) and 3 (sol 6) -> put 6 at idx 2, 4 at idx 3
    let prev = base;
    prev = placeDigit(prev, 2, 6);
    prev = placeDigit(prev, 3, 4);
    prev = placeDigit(prev, 5, 8);
    prev = placeDigit(prev, 6, 9);
    prev = placeDigit(prev, 7, 1);

    const nextConflict = placeDigit(prev, 8, 2);
    const conflictRes = detectCompletedPulses(prev, nextConflict, new Set());
    expect(conflictRes.completedKeys).toContain('row:0');

    // In solution mode, the exact same swapped row must NOT pulse
    const prevSol = setErrorMode(prev, 'solution');
    const nextSol = placeDigit(prevSol, 8, 2);
    const solRes = detectCompletedPulses(prevSol, nextSol, new Set());
    expect(solRes.completedKeys).not.toContain('row:0');
  });

  it('pulses when all 9 placements of a digit are completed conflict-free (including conflict mode)', () => {
    let state = createGameState(
      SAMPLE_ENTRY,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      { settings: { errorMode: 'conflict' } },
    );
    const digitCells: number[] = [];
    for (let i = 0; i < 81; i++) {
      if (SOLVED[i] === 5 && state.grid[i] === 0) digitCells.push(i);
    }
    for (let i = 0; i < digitCells.length - 1; i++) {
      state = placeDigit(state, digitCells[i]!, 5);
    }
    const lastCell = digitCells[digitCells.length - 1]!;
    const next = placeDigit(state, lastCell, 5);

    const res = detectCompletedPulses(state, next, new Set(), { includeDigitInConflict: true });
    expect(res.completedKeys).toContain('digit:5');
    expect(res.cellDelaysMs.size).toBeGreaterThanOrEqual(9);
  });

  it('does not pulse on terminal winning move or erase', () => {
    let state = createGameState(
      SAMPLE_ENTRY,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      { settings: { errorMode: 'solution' } },
    );
    const emptyCells: number[] = [];
    for (let i = 0; i < 81; i++) {
      if (state.grid[i] === 0) emptyCells.push(i);
    }
    for (let i = 0; i < emptyCells.length - 1; i++) {
      state = placeDigit(state, emptyCells[i]!, SOLVED[emptyCells[i]!] as Digit);
    }
    const lastCell = emptyCells[emptyCells.length - 1]!;
    const won = placeDigit(state, lastCell, SOLVED[lastCell] as Digit);
    expect(won.status).toBe('won');
    expect(detectCompletedPulses(state, won, new Set()).completedKeys).toEqual([]);

    const erased = eraseCell(state, emptyCells[0]!);
    expect(detectCompletedPulses(state, erased, new Set()).completedKeys).toEqual([]);
  });

  it('detects simultaneous row, col, and box completion in one placement', () => {
    let state = createGameState(
      SAMPLE_ENTRY,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      { settings: { errorMode: 'solution' } },
    );
    const pivot = 40; // R5C5, empty in SAMPLE_ENTRY? Let's pick an empty cell
    expect(state.grid[40]).toBe(0);

    const targets = new Set<number>([...ROW_CELLS[4]!, ...COL_CELLS[4]!, ...BOX_CELLS[4]!]);
    for (const idx of targets) {
      if (idx === pivot || state.grid[idx] !== 0) continue;
      state = placeDigit(state, idx, SOLVED[idx] as Digit);
    }
    const next = placeDigit(state, pivot, SOLVED[pivot] as Digit);
    const res = detectCompletedPulses(state, next, new Set());
    expect(res.completedKeys).toEqual(expect.arrayContaining(['row:4', 'col:4', 'box:4']));
    expect(res.cellDelaysMs.get(pivot)).toBe(0);
  });
});
