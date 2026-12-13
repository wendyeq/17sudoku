import type {
  DifficultyTier,
  Digit,
  TechniqueCode,
  TechniqueMeta,
  UnitType,
} from './types.ts';

export const GRID_SIZE = 81;
export const ALL_CANDIDATES = 0x1ff; // 9 bits: bits 0..8 represent digits 1..9

export const DIGITS: readonly Digit[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export const DIGIT_BIT: readonly number[] = [
  0,
  1 << 0,
  1 << 1,
  1 << 2,
  1 << 3,
  1 << 4,
  1 << 5,
  1 << 6,
  1 << 7,
  1 << 8,
];

// Precomputed popcount and lowest-set-digit (1..9) for all 9-bit masks (0..511)
export const POPCOUNT_512 = new Uint8Array(512);
export const LOWEST_DIGIT_512 = new Uint8Array(512);

for (let mask = 1; mask < 512; mask++) {
  POPCOUNT_512[mask] = (POPCOUNT_512[mask >> 1] ?? 0) + (mask & 1);
  let bit = 1;
  let digit = 1;
  while ((mask & bit) === 0) {
    bit <<= 1;
    digit++;
  }
  LOWEST_DIGIT_512[mask] = digit;
}

export const ROW_OF = new Uint8Array(GRID_SIZE);
export const COL_OF = new Uint8Array(GRID_SIZE);
export const BOX_OF = new Uint8Array(GRID_SIZE);

for (let i = 0; i < GRID_SIZE; i++) {
  const r = Math.floor(i / 9);
  const c = i % 9;
  ROW_OF[i] = r;
  COL_OF[i] = c;
  BOX_OF[i] = Math.floor(r / 3) * 3 + Math.floor(c / 3);
}

const rowCells: number[][] = Array.from({ length: 9 }, () => []);
const colCells: number[][] = Array.from({ length: 9 }, () => []);
const boxCells: number[][] = Array.from({ length: 9 }, () => []);

for (let i = 0; i < GRID_SIZE; i++) {
  rowCells[ROW_OF[i]!]!.push(i);
  colCells[COL_OF[i]!]!.push(i);
  boxCells[BOX_OF[i]!]!.push(i);
}

export const ROW_CELLS: readonly (readonly number[])[] = rowCells;
export const COL_CELLS: readonly (readonly number[])[] = colCells;
export const BOX_CELLS: readonly (readonly number[])[] = boxCells;

// 27 units: 0..8 = rows, 9..17 = cols, 18..26 = boxes
export const UNITS: readonly (readonly number[])[] = [
  ...rowCells,
  ...colCells,
  ...boxCells,
];

export const UNIT_META: readonly { readonly type: UnitType; readonly index: number }[] = [
  ...Array.from({ length: 9 }, (_, index) => ({ type: 'row' as const, index })),
  ...Array.from({ length: 9 }, (_, index) => ({ type: 'col' as const, index })),
  ...Array.from({ length: 9 }, (_, index) => ({ type: 'box' as const, index })),
];

// Each cell belongs to 3 units: [rowUnit, colUnit, boxUnit]
export const CELL_UNITS: readonly (readonly [number, number, number])[] = Array.from(
  { length: GRID_SIZE },
  (_, i) => [ROW_OF[i]!, 9 + COL_OF[i]!, 18 + BOX_OF[i]!] as const,
);

// 20 peers for each cell, sorted ascending, plus flat O(1) adjacency lookup table
export const IS_PEER = new Uint8Array(GRID_SIZE * GRID_SIZE);
const peers: number[][] = Array.from({ length: GRID_SIZE }, () => []);

for (let i = 0; i < GRID_SIZE; i++) {
  const r = ROW_OF[i]!;
  const c = COL_OF[i]!;
  const b = BOX_OF[i]!;
  const list = peers[i]!;
  for (let j = 0; j < GRID_SIZE; j++) {
    if (j === i) continue;
    if (ROW_OF[j] === r || COL_OF[j] === c || BOX_OF[j] === b) {
      list.push(j);
      IS_PEER[i * GRID_SIZE + j] = 1;
    }
  }
}

export const PEERS: readonly (readonly number[])[] = peers;

export function arePeers(a: number, b: number): boolean {
  return IS_PEER[a * GRID_SIZE + b] === 1;
}

export const TECHNIQUE_ORDER: readonly TechniqueCode[] = [
  'NS',
  'HS_BOX',
  'HS_LINE',
  'LOCKED',
  'NP',
  'HP',
  'NT',
  'HT',
  'XW',
  'XYW',
  'SF',
  'GUESS',
];

export const TECHNIQUE_INFO: Readonly<Record<TechniqueCode, TechniqueMeta>> = {
  NS: { code: 'NS', level: 1, rank: 1, weight: 1, name: 'Naked Single' },
  HS_BOX: { code: 'HS_BOX', level: 2, rank: 2, weight: 2, name: 'Hidden Single (Box)' },
  HS_LINE: { code: 'HS_LINE', level: 2, rank: 3, weight: 3, name: 'Hidden Single (Line)' },
  LOCKED: { code: 'LOCKED', level: 3, rank: 4, weight: 10, name: 'Locked Candidates' },
  NP: { code: 'NP', level: 4, rank: 5, weight: 15, name: 'Naked Pair' },
  HP: { code: 'HP', level: 5, rank: 6, weight: 20, name: 'Hidden Pair' },
  NT: { code: 'NT', level: 6, rank: 7, weight: 25, name: 'Naked Triple' },
  HT: { code: 'HT', level: 7, rank: 8, weight: 35, name: 'Hidden Triple' },
  XW: { code: 'XW', level: 8, rank: 9, weight: 50, name: 'X-Wing' },
  XYW: { code: 'XYW', level: 9, rank: 10, weight: 65, name: 'XY-Wing' },
  SF: { code: 'SF', level: 10, rank: 11, weight: 80, name: 'Swordfish' },
  GUESS: { code: 'GUESS', level: 99, rank: 12, weight: 100, name: 'Guess / Beyond L10' },
};

export const DIFFICULTY_TIERS: readonly DifficultyTier[] = [
  'easy',
  'medium',
  'hard',
  'clue17',
];

export function createEmptyTechCounts(): Record<TechniqueCode, number> {
  return {
    NS: 0,
    HS_BOX: 0,
    HS_LINE: 0,
    LOCKED: 0,
    NP: 0,
    HP: 0,
    NT: 0,
    HT: 0,
    XW: 0,
    XYW: 0,
    SF: 0,
    GUESS: 0,
  };
}

export function maskToDigits(mask: number): Digit[] {
  const digits: Digit[] = [];
  let m = mask & ALL_CANDIDATES;
  while (m !== 0) {
    const bit = m & -m;
    digits.push(LOWEST_DIGIT_512[bit] as Digit);
    m ^= bit;
  }
  return digits;
}

export function cellLabel(cell: number): string {
  return `R${ROW_OF[cell]! + 1}C${COL_OF[cell]! + 1}`;
}
