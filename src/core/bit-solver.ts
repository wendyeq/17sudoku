import {
  ALL_CANDIDATES,
  BOX_OF,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  POPCOUNT_512,
  ROW_OF,
  UNITS,
} from './constants.ts';
import type { BitSolveResult } from './types.ts';

export function isValidPuzzleString(input: string): boolean {
  if (input.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const code = input.charCodeAt(i);
    if (code < 48 || code > 57) return false; // '0'..'9'
  }
  return true;
}

export function parsePuzzle(input: string): Uint8Array | null {
  if (!isValidPuzzleString(input)) return null;
  const grid = new Uint8Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    grid[i] = input.charCodeAt(i) - 48;
  }
  return grid;
}

export function gridToString(grid: Uint8Array): string {
  let out = '';
  for (let i = 0; i < GRID_SIZE; i++) {
    out += String.fromCharCode(48 + (grid[i] ?? 0));
  }
  return out;
}

export function countClues(input: string | Uint8Array): number {
  let count = 0;
  if (typeof input === 'string') {
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      if (code >= 49 && code <= 57) count++;
    }
  } else {
    for (let i = 0; i < input.length; i++) {
      const v = input[i]!;
      if (v >= 1 && v <= 9) count++;
    }
  }
  return count;
}

export function isValidSolution(input: string | Uint8Array): boolean {
  const grid = typeof input === 'string' ? parsePuzzle(input) : input;
  if (!grid || grid.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v < 1 || v > 9) return false;
  }
  for (let u = 0; u < UNITS.length; u++) {
    const cells = UNITS[u]!;
    let mask = 0;
    for (let k = 0; k < 9; k++) {
      mask |= DIGIT_BIT[grid[cells[k]!]!]!;
    }
    if (mask !== ALL_CANDIDATES) return false;
  }
  return true;
}

/**
 * 9-bit bitmask + MRV backtracking solver.
 * - Detects malformed input and initial row/col/box conflicts.
 * - Supports `limit` (default 2) for uniqueness verification.
 */
export function solveBitmask(
  input: string | Uint8Array,
  limit = 2,
): BitSolveResult {
  if (limit < 1) {
    throw new RangeError(`limit must be >= 1, got ${limit}`);
  }

  let grid: Uint8Array;
  if (typeof input === 'string') {
    const parsed = parsePuzzle(input);
    if (!parsed) {
      return {
        status: 'invalid',
        solutionCount: 0,
        solution: null,
        solutionString: null,
        error: 'Invalid puzzle format: expected 81 digits (0-9)',
      };
    }
    grid = parsed;
  } else {
    if (input.length !== GRID_SIZE) {
      return {
        status: 'invalid',
        solutionCount: 0,
        solution: null,
        solutionString: null,
        error: `Invalid grid length: expected 81, got ${input.length}`,
      };
    }
    grid = new Uint8Array(input);
    for (let i = 0; i < GRID_SIZE; i++) {
      const v = grid[i]!;
      if (v > 9) {
        return {
          status: 'invalid',
          solutionCount: 0,
          solution: null,
          solutionString: null,
          error: `Invalid digit ${v} at cell ${i}`,
        };
      }
    }
  }

  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  const emptyCells = new Uint8Array(GRID_SIZE);
  let emptyCount = 0;

  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v === 0) {
      emptyCells[emptyCount++] = i;
      continue;
    }
    const r = ROW_OF[i]!;
    const c = COL_OF[i]!;
    const b = BOX_OF[i]!;
    const bit = DIGIT_BIT[v]!;
    if (((rowMask[r]! | colMask[c]! | boxMask[b]!) & bit) !== 0) {
      return {
        status: 'invalid',
        solutionCount: 0,
        solution: null,
        solutionString: null,
        error: `Initial conflict for digit ${v} at cell ${i} (R${r + 1}C${c + 1})`,
      };
    }
    rowMask[r]! |= bit;
    colMask[c]! |= bit;
    boxMask[b]! |= bit;
  }

  let solutionCount = 0;
  let firstSolution: Uint8Array | null = null;

  function dfs(depth: number): void {
    if (depth === emptyCount) {
      solutionCount++;
      if (solutionCount === 1) {
        firstSolution = new Uint8Array(grid);
      }
      return;
    }

    // MRV: pick the empty cell with fewest available candidates
    let bestIdx = depth;
    let bestMask = 0;
    let bestCount = 10;

    for (let k = depth; k < emptyCount; k++) {
      const cell = emptyCells[k]!;
      const avail =
        ALL_CANDIDATES &
        ~(rowMask[ROW_OF[cell]!]! | colMask[COL_OF[cell]!]! | boxMask[BOX_OF[cell]!]!);
      const cnt = POPCOUNT_512[avail]!;
      if (cnt === 0) return; // dead end
      if (cnt < bestCount) {
        bestCount = cnt;
        bestMask = avail;
        bestIdx = k;
        if (cnt === 1) break;
      }
    }

    // Swap chosen cell into emptyCells[depth]
    const cell = emptyCells[bestIdx]!;
    emptyCells[bestIdx] = emptyCells[depth]!;
    emptyCells[depth] = cell;

    const r = ROW_OF[cell]!;
    const c = COL_OF[cell]!;
    const b = BOX_OF[cell]!;

    let avail = bestMask;
    while (avail !== 0) {
      const bit = avail & -avail;
      avail ^= bit;
      const digit = LOWEST_DIGIT_512[bit]!;

      grid[cell] = digit;
      rowMask[r]! |= bit;
      colMask[c]! |= bit;
      boxMask[b]! |= bit;

      dfs(depth + 1);

      rowMask[r]! ^= bit;
      colMask[c]! ^= bit;
      boxMask[b]! ^= bit;
      grid[cell] = 0;

      if (solutionCount >= limit) {
        break;
      }
    }

    // Restore emptyCells order
    emptyCells[depth] = emptyCells[bestIdx]!;
    emptyCells[bestIdx] = cell;
  }

  dfs(0);

  if (solutionCount === 0) {
    return {
      status: 'none',
      solutionCount: 0,
      solution: null,
      solutionString: null,
    };
  }

  const solStr = firstSolution ? gridToString(firstSolution) : null;
  if (solutionCount === 1) {
    return {
      status: limit === 1 ? 'found' : 'unique',
      solutionCount: 1,
      solution: firstSolution,
      solutionString: solStr,
    };
  }

  return {
    status: 'multiple',
    solutionCount,
    solution: firstSolution,
    solutionString: solStr,
  };
}

export function hasUniqueSolution(input: string | Uint8Array): boolean {
  return solveBitmask(input, 2).status === 'unique';
}

export function solveSudoku(input: string | Uint8Array): string | null {
  const res = solveBitmask(input, 2);
  return res.status === 'unique' ? res.solutionString : null;
}

/**
 * Fast first-solution solver (limit = 1).
 * Intended for pre-validated puzzles on the frontend to compute the completed grid immediately.
 */
export function solveFirstSolution(input: string | Uint8Array): string | null {
  const res = solveBitmask(input, 1);
  return res.solutionString;
}
