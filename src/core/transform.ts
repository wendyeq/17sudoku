import { GRID_SIZE } from './constants.ts';
import type { BoardTransform } from './types.ts';

function isValidPuzzleString(input: string): boolean {
  if (input.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const code = input.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

export interface SeededRng {
  next(): number; // [0, 1)
  nextUint32(): number;
  nextInt(maxExclusive: number): number;
  shuffle<T>(items: T[]): T[];
}

/**
 * Deterministic 32-bit PRNG (Mulberry32).
 */
export function createRng(seed: number): SeededRng {
  let state = seed >>> 0;

  function nextUint32(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function next(): number {
    return nextUint32() / 0x100000000;
  }

  function nextInt(maxExclusive: number): number {
    if (maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be > 0, got ${maxExclusive}`);
    }
    return Math.floor(next() * maxExclusive);
  }

  function shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = items[i]!;
      items[i] = items[j]!;
      items[j] = tmp;
    }
    return items;
  }

  return { next, nextUint32, nextInt, shuffle };
}

/**
 * Generates an isomorphic Sudoku transform preserving uniqueness and intrinsic logical difficulty
 * (heuristic scores that depend on fixed scan order may still vary slightly across isomorphs):
 * - digit relabeling (1..9 permutation)
 * - optional transpose (diagonal reflection)
 * - band permutation & within-band row permutations
 * - stack permutation & within-stack column permutations
 */
export function generateTransform(seedOrRng: number | SeededRng): BoardTransform {
  const rng = typeof seedOrRng === 'number' ? createRng(seedOrRng) : seedOrRng;

  // Digit permutation: 0 -> 0, 1..9 -> shuffled 1..9
  const digits = rng.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const digitMap = new Uint8Array(10);
  digitMap[0] = 0;
  for (let d = 1; d <= 9; d++) {
    digitMap[d] = digits[d - 1]!;
  }

  // Row permutation preserving bands
  const bands = rng.shuffle([0, 1, 2]);
  const rowMap = new Uint8Array(9);
  for (let newBand = 0; newBand < 3; newBand++) {
    const oldBand = bands[newBand]!;
    const within = rng.shuffle([0, 1, 2]);
    for (let offset = 0; offset < 3; offset++) {
      const oldRow = oldBand * 3 + within[offset]!;
      const newRow = newBand * 3 + offset;
      rowMap[oldRow] = newRow;
    }
  }

  // Col permutation preserving stacks
  const stacks = rng.shuffle([0, 1, 2]);
  const colMap = new Uint8Array(9);
  for (let newStack = 0; newStack < 3; newStack++) {
    const oldStack = stacks[newStack]!;
    const within = rng.shuffle([0, 1, 2]);
    for (let offset = 0; offset < 3; offset++) {
      const oldCol = oldStack * 3 + within[offset]!;
      const newCol = newStack * 3 + offset;
      colMap[oldCol] = newCol;
    }
  }

  const transpose = (rng.nextUint32() & 1) === 1;
  const cellMap = new Uint8Array(GRID_SIZE);

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const oldCell = r * 9 + c;
      let nr = rowMap[r]!;
      let nc = colMap[c]!;
      if (transpose) {
        const tmp = nr;
        nr = nc;
        nc = tmp;
      }
      cellMap[oldCell] = nr * 9 + nc;
    }
  }

  return { digitMap, cellMap, transpose };
}

export function applyTransform(puzzle: string, transform: BoardTransform): string {
  if (!isValidPuzzleString(puzzle)) {
    throw new Error('Invalid puzzle string: expected 81 digits (0-9)');
  }
  const out = new Uint8Array(GRID_SIZE);
  for (let oldCell = 0; oldCell < GRID_SIZE; oldCell++) {
    const digit = puzzle.charCodeAt(oldCell) - 48;
    const newCell = transform.cellMap[oldCell]!;
    out[newCell] = transform.digitMap[digit]!;
  }
  let s = '';
  for (let i = 0; i < GRID_SIZE; i++) {
    s += String.fromCharCode(48 + out[i]!);
  }
  return s;
}

export function transformPuzzle(puzzle: string, seed: number): string {
  return applyTransform(puzzle, generateTransform(seed));
}

export function transformPair(
  puzzle: string,
  solution: string,
  seed: number,
): { readonly puzzle: string; readonly solution: string } {
  const tf = generateTransform(seed);
  return {
    puzzle: applyTransform(puzzle, tf),
    solution: applyTransform(solution, tf),
  };
}

/**
 * Generates a D4 dihedral symmetry transform (4 rotations × optional reflection)
 * plus digit relabeling. Strictly preserves both main and anti-diagonals, making it
 * valid for Diagonal Sudoku (Sudoku X).
 */
export function generateDiagonalTransform(seedOrRng: number | SeededRng): BoardTransform {
  const rng = typeof seedOrRng === 'number' ? createRng(seedOrRng) : seedOrRng;

  const digits = rng.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const digitMap = new Uint8Array(10);
  digitMap[0] = 0;
  for (let d = 1; d <= 9; d++) {
    digitMap[d] = digits[d - 1]!;
  }

  const rot = rng.nextInt(4); // 0, 90, 180, 270 deg clockwise
  const flip = (rng.nextUint32() & 1) === 1;
  const cellMap = new Uint8Array(GRID_SIZE);

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      let nr = r;
      let nc = c;
      if (flip) {
        nc = 8 - nc;
      }
      for (let k = 0; k < rot; k++) {
        const tmp = nr;
        nr = nc;
        nc = 8 - tmp;
      }
      cellMap[r * 9 + c] = nr * 9 + nc;
    }
  }

  return { digitMap, cellMap, transpose: (rot & 1) === 1 };
}

export function transformDiagonalPuzzle(puzzle: string, seed: number): string {
  return applyTransform(puzzle, generateDiagonalTransform(seed));
}
