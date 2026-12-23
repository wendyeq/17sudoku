import {
  BOX_CELLS,
  COL_CELLS,
  GRID_SIZE,
  ROW_CELLS,
  UNITS,
  UNIT_META,
} from './constants.ts';
import type { DiagonalTier, SudokuVariant, UnitType } from './types.ts';

export const DIAGONAL_TIERS: readonly DiagonalTier[] = ['easy', 'medium', 'hard'];

export const MAIN_DIAG_CELLS: readonly number[] = [0, 10, 20, 30, 40, 50, 60, 70, 80];
export const ANTI_DIAG_CELLS: readonly number[] = [8, 16, 24, 32, 40, 48, 56, 64, 72];
export const DIAGONAL_CELLS: readonly (readonly number[])[] = [
  MAIN_DIAG_CELLS,
  ANTI_DIAG_CELLS,
];

export const ON_MAIN_DIAG = new Uint8Array(GRID_SIZE);
export const ON_ANTI_DIAG = new Uint8Array(GRID_SIZE);
for (const idx of MAIN_DIAG_CELLS) ON_MAIN_DIAG[idx] = 1;
for (const idx of ANTI_DIAG_CELLS) ON_ANTI_DIAG[idx] = 1;

export function isMainDiagonalCell(cell: number): boolean {
  return ON_MAIN_DIAG[cell] === 1;
}

export function isAntiDiagonalCell(cell: number): boolean {
  return ON_ANTI_DIAG[cell] === 1;
}

export function isDiagonalCell(cell: number): boolean {
  return ON_MAIN_DIAG[cell] === 1 || ON_ANTI_DIAG[cell] === 1;
}

export interface VariantUnitMeta {
  readonly type: UnitType;
  readonly index: number;
}

export interface VariantTopology {
  readonly variant: SudokuVariant;
  readonly unitCount: number;
  readonly allUnitsMask: number;
  /** Standard order: 0..8 rows, 9..17 cols, 18..26 boxes, [27 mainDiag, 28 antiDiag]. */
  readonly units: readonly (readonly number[])[];
  readonly unitMeta: readonly VariantUnitMeta[];
  /** Indices into `units` ordered boxes first, then rows, cols, [mainDiag, antiDiag]. */
  readonly boxFirstOrder: readonly number[];
  /** Flat unit cells ordered by `boxFirstOrder` (length `unitCount * 9`). */
  readonly boxFirstUnitsFlat: Uint8Array;
  /** For each cell, unit indices in `units` order. */
  readonly cellUnits: readonly (readonly number[])[];
  /** For each cell, bitmask of unit positions in `boxFirstOrder` (for dirty-unit tracking). */
  readonly cellUnitBits: Int32Array;
  /** For each cell, unit positions in `boxFirstOrder`. */
  readonly cellBoxFirstUnits: readonly (readonly number[])[];
  /** For each cell, sorted peer cell indices (classic: 20; diagonal: 20 / 26 / 32). */
  readonly peers: readonly (readonly number[])[];
  /** Flattened variable-length peers table indexed by `peersOffset[c]` and `peersCount[c]`. */
  readonly peersFlat: Uint8Array;
  readonly peersOffset: Uint16Array;
  readonly peersCount: Uint8Array;
  /** 81x81 O(1) adjacency lookup table. */
  readonly isPeer: Uint8Array;
}

function buildTopology(variant: SudokuVariant): VariantTopology {
  const units: readonly (readonly number[])[] =
    variant === 'diagonal'
      ? [...UNITS, MAIN_DIAG_CELLS, ANTI_DIAG_CELLS]
      : UNITS;

  const unitMeta: readonly VariantUnitMeta[] =
    variant === 'diagonal'
      ? [
          ...UNIT_META,
          { type: 'diag', index: 0 },
          { type: 'diag', index: 1 },
        ]
      : UNIT_META;

  const unitCount = units.length;
  const allUnitsMask = (1 << unitCount) - 1;

  // Box-first order: boxes (18..26), rows (0..8), cols (9..17), optional diags (27, 28)
  const boxFirstOrder: number[] = [];
  for (let i = 18; i < 27; i++) boxFirstOrder.push(i);
  for (let i = 0; i < 9; i++) boxFirstOrder.push(i);
  for (let i = 9; i < 18; i++) boxFirstOrder.push(i);
  if (variant === 'diagonal') {
    boxFirstOrder.push(27, 28);
  }

  const boxFirstUnitsFlat = new Uint8Array(unitCount * 9);
  for (let p = 0; p < unitCount; p++) {
    const src = units[boxFirstOrder[p]!]!;
    const off = p * 9;
    for (let k = 0; k < 9; k++) {
      boxFirstUnitsFlat[off + k] = src[k]!;
    }
  }

  // Build per-cell unit lists in both standard order and box-first order
  const cellUnitsArr: number[][] = Array.from({ length: GRID_SIZE }, () => []);
  for (let u = 0; u < unitCount; u++) {
    for (const c of units[u]!) {
      cellUnitsArr[c]!.push(u);
    }
  }

  const cellBoxFirstUnitsArr: number[][] = Array.from({ length: GRID_SIZE }, () => []);
  const cellUnitBits = new Int32Array(GRID_SIZE);
  for (let p = 0; p < unitCount; p++) {
    const u = boxFirstOrder[p]!;
    const bit = 1 << p;
    for (const c of units[u]!) {
      cellBoxFirstUnitsArr[c]!.push(p);
      cellUnitBits[c] = cellUnitBits[c]! | bit;
    }
  }

  // Build peer lists & flat adjacency table
  const isPeer = new Uint8Array(GRID_SIZE * GRID_SIZE);
  const peersArr: number[][] = Array.from({ length: GRID_SIZE }, () => []);
  let totalPeers = 0;

  for (let i = 0; i < GRID_SIZE; i++) {
    const seen = new Uint8Array(GRID_SIZE);
    seen[i] = 1;
    for (const u of cellUnitsArr[i]!) {
      for (const j of units[u]!) {
        if (seen[j] === 0) {
          seen[j] = 1;
          isPeer[i * GRID_SIZE + j] = 1;
        }
      }
    }
    const list = peersArr[i]!;
    for (let j = 0; j < GRID_SIZE; j++) {
      if (j !== i && seen[j] === 1) {
        list.push(j);
      }
    }
    totalPeers += list.length;
  }

  const peersFlat = new Uint8Array(totalPeers);
  const peersOffset = new Uint16Array(GRID_SIZE);
  const peersCount = new Uint8Array(GRID_SIZE);
  let cursor = 0;
  for (let i = 0; i < GRID_SIZE; i++) {
    const list = peersArr[i]!;
    peersOffset[i] = cursor;
    peersCount[i] = list.length;
    for (let k = 0; k < list.length; k++) {
      peersFlat[cursor + k] = list[k]!;
    }
    cursor += list.length;
  }

  // Sanity guard for classic ordering consistency
  if (BOX_CELLS.length !== 9 || ROW_CELLS.length !== 9 || COL_CELLS.length !== 9) {
    throw new Error('Unexpected base unit geometry');
  }

  return {
    variant,
    unitCount,
    allUnitsMask,
    units,
    unitMeta,
    boxFirstOrder,
    boxFirstUnitsFlat,
    cellUnits: cellUnitsArr,
    cellUnitBits,
    cellBoxFirstUnits: cellBoxFirstUnitsArr,
    peers: peersArr,
    peersFlat,
    peersOffset,
    peersCount,
    isPeer,
  };
}

export const CLASSIC_TOPOLOGY: VariantTopology = buildTopology('classic');
export const DIAGONAL_TOPOLOGY: VariantTopology = buildTopology('diagonal');

export function getTopology(variant: SudokuVariant = 'classic'): VariantTopology {
  return variant === 'diagonal' ? DIAGONAL_TOPOLOGY : CLASSIC_TOPOLOGY;
}

export function areVariantPeers(
  a: number,
  b: number,
  variant: SudokuVariant = 'classic',
): boolean {
  return getTopology(variant).isPeer[a * GRID_SIZE + b] === 1;
}
