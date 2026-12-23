import {
  ALL_CANDIDATES,
  DIGIT_BIT,
  GRID_SIZE,
} from '../../core/constants.ts';
import type { SudokuVariant } from '../../core/types.ts';
import { getTopology } from '../../core/variants.ts';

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

export function isValidSolution(
  input: string | Uint8Array,
  variant: SudokuVariant = 'classic',
): boolean {
  const grid = typeof input === 'string' ? parsePuzzle(input) : input;
  if (!grid || grid.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v < 1 || v > 9) return false;
  }
  const { units } = getTopology(variant);
  for (let u = 0; u < units.length; u++) {
    const cells = units[u]!;
    let mask = 0;
    for (let k = 0; k < 9; k++) {
      mask |= DIGIT_BIT[grid[cells[k]!]!]!;
    }
    if (mask !== ALL_CANDIDATES) return false;
  }
  return true;
}

export function findBoardConflicts(
  grid: Uint8Array,
  variant: SudokuVariant = 'classic',
): number[] {
  const { units } = getTopology(variant);
  const conflicts = new Set<number>();
  for (let u = 0; u < units.length; u++) {
    const cells = units[u]!;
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

export function computePureLegalCandidates(
  grid: Uint8Array,
  variant: SudokuVariant = 'classic',
): Uint16Array {
  const topo = getTopology(variant);
  const unitUsed = new Uint16Array(topo.unitCount);

  for (let u = 0; u < topo.unitCount; u++) {
    const cells = topo.units[u]!;
    let mask = 0;
    for (let k = 0; k < 9; k++) {
      const v = grid[cells[k]!]!;
      if (v !== 0) mask |= DIGIT_BIT[v]!;
    }
    unitUsed[u] = mask;
  }

  const cand = new Uint16Array(GRID_SIZE);
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      let used = 0;
      const cellUnits = topo.cellUnits[i]!;
      for (let k = 0; k < cellUnits.length; k++) {
        used |= unitUsed[cellUnits[k]!]!;
      }
      cand[i] = ALL_CANDIDATES & ~used;
    }
  }
  return cand;
}
