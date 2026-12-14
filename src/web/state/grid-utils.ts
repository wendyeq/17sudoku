import {
  ALL_CANDIDATES,
  BOX_OF,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  ROW_OF,
  UNITS,
} from '../../core/constants.ts';

export function isValidPuzzleString(input: string): boolean {
  if (input.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const code = input.charCodeAt(i);
    if (code < 48 || code > 57) return false;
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
    out += String(grid[i] ?? 0);
  }
  return out;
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

export function findBoardConflicts(grid: Uint8Array): number[] {
  const conflicts = new Set<number>();
  for (let u = 0; u < UNITS.length; u++) {
    const cells = UNITS[u]!;
    const firstSeen = new Int8Array(10).fill(-1);
    for (let k = 0; k < 9; k++) {
      const cell = cells[k]!;
      const d = grid[cell]!;
      if (d === 0) continue;
      const prev = firstSeen[d]!;
      if (prev !== -1) {
        conflicts.add(prev);
        conflicts.add(cell);
      } else {
        firstSeen[d] = cell;
      }
    }
  }
  return Array.from(conflicts).sort((a, b) => a - b);
}

export function computePureLegalCandidates(grid: Uint8Array): Uint16Array {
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

  const cand = new Uint16Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      cand[i] =
        ALL_CANDIDATES &
        ~(rowUsed[ROW_OF[i]!]! | colUsed[COL_OF[i]!]! | boxUsed[BOX_OF[i]!]!);
    }
  }
  return cand;
}
