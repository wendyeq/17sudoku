import {
  ALL_CANDIDATES,
  BOX_CELLS,
  BOX_OF,
  COL_CELLS,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  POPCOUNT_512,
  ROW_CELLS,
  ROW_OF,
  TECHNIQUE_INFO,
  cellLabel,
  createEmptyTechCounts,
  maskToDigits,
} from './constants.ts';
import { parsePuzzle } from './bit-solver.ts';
import type {
  Digit,
  EliminationAction,
  HumanHintResult,
  HumanSolveOptions,
  HumanSolveResult,
  PlacementChainResult,
  SolveStep,
  SudokuVariant,
  TechniqueCode,
  UnitType,
} from './types.ts';
import { getTopology, type VariantTopology } from './variants.ts';

const CLASSIC_LINE_UNITS: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
];
const DIAGONAL_LINE_UNITS: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 27, 28,
];

function parseInputGrid(input: string | Uint8Array): Uint8Array {
  if (typeof input === 'string') {
    const parsed = parsePuzzle(input);
    if (!parsed) {
      throw new Error('Invalid puzzle format: expected 81 digits (0-9)');
    }
    return parsed;
  }
  if (input.length !== GRID_SIZE) {
    throw new Error(`Invalid grid length: expected 81, got ${input.length}`);
  }
  const grid = new Uint8Array(input);
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i]! > 9) {
      throw new Error(`Invalid digit ${grid[i]!} at cell ${i}`);
    }
  }
  return grid;
}

/**
 * Finds all cell indices participating in a row/col/box(/diagonal) duplicate-digit conflict.
 */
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

function collectContradictionCells(
  grid: Uint8Array,
  cand: Uint16Array,
  topo: VariantTopology,
): number[] {
  let out: Set<number> | null = null;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0 && cand[i] === 0) {
      if (out === null) out = new Set<number>();
      out.add(i);
    }
  }
  // Also detect unit-level contradictions: an unplaced digit has no legal cell left in any unit
  for (let u = 0; u < topo.unitCount; u++) {
    const cells = topo.units[u]!;
    let placedMask = 0;
    let candMask = 0;
    for (let k = 0; k < 9; k++) {
      const cell = cells[k]!;
      const v = grid[cell]!;
      if (v !== 0) {
        placedMask |= DIGIT_BIT[v]!;
      } else {
        candMask |= cand[cell]!;
      }
    }
    if ((placedMask | candMask) !== ALL_CANDIDATES) {
      if (out === null) out = new Set<number>();
      for (let k = 0; k < 9; k++) {
        const cell = cells[k]!;
        if (grid[cell] === 0) out.add(cell);
      }
    }
  }
  return out ? Array.from(out).sort((a, b) => a - b) : [];
}

function formatUnit(type: UnitType, index: number): string {
  if (type === 'diag') return index === 0 ? 'Main Diagonal' : 'Anti-Diagonal';
  const label = type === 'row' ? 'Row' : type === 'col' ? 'Col' : 'Box';
  return `${label} ${index + 1}`;
}

function formatCells(cells: readonly number[]): string {
  return cells.map(cellLabel).join(', ');
}

function formatElims(elims: readonly EliminationAction[]): string {
  return elims
    .map((e) => `${cellLabel(e.cell)} (-${e.digits.join(',')})`)
    .join(', ');
}

/**
 * 10-technique human logical solver scanning strictly in L1..L10 order:
 *   L1:  NS (1)
 *   L2:  HS_BOX (2), HS_LINE (3)
 *   L3:  LOCKED (10)
 *   L4:  NP (15)
 *   L5:  HP (20)
 *   L6:  NT (25)
 *   L7:  HT (35)
 *   L8:  XW (50)
 *   L9:  XYW (65)
 *   L10: SF (80)
 * Beyond L10 => marks GUESS / requiresGuess = true.
 */
export function humanSolve(
  input: string | Uint8Array,
  options: HumanSolveOptions = {},
): HumanSolveResult {
  const variant = options.variant ?? 'classic';
  const topo = getTopology(variant);
  const recordSteps = options.recordSteps ?? true;
  const maxSteps = options.maxSteps ?? 1000;
  const stopOnFirstStep = options.stopOnFirstStep ?? false;
  const stopOnFirstPlacement = options.stopOnFirstPlacement ?? false;
  const initialCandidates = options.initialCandidates;

  if (initialCandidates !== undefined && initialCandidates.length !== GRID_SIZE) {
    throw new Error(
      `Invalid initialCandidates length: expected 81, got ${initialCandidates.length}`,
    );
  }

  const grid = parseInputGrid(input);

  const cand = new Uint16Array(GRID_SIZE);
  cand.fill(ALL_CANDIDATES);

  // Validate initial board & populate candidates across all variant units
  const unitUsed = new Uint16Array(topo.unitCount);
  let emptyCount = 0;

  for (let i = 0; i < GRID_SIZE; i++) {
    const v = grid[i]!;
    if (v === 0) {
      emptyCount++;
      continue;
    }
    const bit = DIGIT_BIT[v]!;
    const cellUnits = topo.cellUnits[i]!;
    for (let k = 0; k < cellUnits.length; k++) {
      const u = cellUnits[k]!;
      if ((unitUsed[u]! & bit) !== 0) {
        throw new Error(`Initial conflict for digit ${v} at ${cellLabel(i)}`);
      }
      unitUsed[u]! |= bit;
    }
    cand[i] = 0;
  }

  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      let used = 0;
      const cellUnits = topo.cellUnits[i]!;
      for (let k = 0; k < cellUnits.length; k++) {
        used |= unitUsed[cellUnits[k]!]!;
      }
      const legalMask = ALL_CANDIDATES & ~used;
      cand[i] =
        initialCandidates !== undefined
          ? legalMask & (initialCandidates[i]! & ALL_CANDIDATES)
          : legalMask;
    }
  }

  const techCounts = createEmptyTechCounts();
  const steps: SolveStep[] = [];
  let maxTech: TechniqueCode = 'NS';
  let score = 0;

  // Reusable scratch buffers to avoid allocations in hot loops
  const scratchCells = new Uint8Array(9);
  const posMask = new Uint16Array(10);
  const candDigits = new Uint8Array(9);
  const lineMasks = new Uint16Array(9);
  const lineIndices = new Uint8Array(9);
  const bivalues = new Uint8Array(GRID_SIZE);

  function placeDigit(cell: number, digit: Digit): void {
    grid[cell] = digit;
    cand[cell] = 0;
    emptyCount--;
    const clearBit = ~DIGIT_BIT[digit]!;
    const peers = topo.peers[cell]!;
    for (let k = 0; k < peers.length; k++) {
      cand[peers[k]!]! &= clearBit;
    }
  }

  function recordUsage(tech: TechniqueCode, step?: SolveStep): void {
    const info = TECHNIQUE_INFO[tech];
    techCounts[tech]++;
    score += info.weight;
    if (info.rank > TECHNIQUE_INFO[maxTech].rank) {
      maxTech = tech;
    }
    if (recordSteps && step) {
      steps.push(step);
    }
  }

  // L1: Naked Single
  function tryNakedSingle(): boolean {
    for (let i = 0; i < GRID_SIZE; i++) {
      const m = cand[i]!;
      if (m !== 0 && POPCOUNT_512[m] === 1) {
        const digit = LOWEST_DIGIT_512[m] as Digit;
        placeDigit(i, digit);
        recordUsage(
          'NS',
          recordSteps
            ? {
                technique: 'NS',
                level: 1,
                weight: TECHNIQUE_INFO.NS.weight,
                focusCells: [i],
                digits: [digit],
                placements: [{ cell: i, digit }],
                eliminations: [],
                explanation: `Naked Single: ${cellLabel(i)} = ${digit}`,
              }
            : undefined,
        );
        return true;
      }
    }
    return false;
  }

  // L2a: Hidden Single in Box
  function tryHiddenSingleBox(): boolean {
    for (let b = 0; b < 9; b++) {
      const cells = BOX_CELLS[b]!;
      let once = 0;
      let more = 0;
      for (let k = 0; k < 9; k++) {
        const m = cand[cells[k]!]!;
        more |= once & m;
        once |= m;
      }
      const singles = once & ~more;
      if (singles !== 0) {
        const bit = singles & -singles;
        const digit = LOWEST_DIGIT_512[bit] as Digit;
        for (let k = 0; k < 9; k++) {
          const cell = cells[k]!;
          if ((cand[cell]! & bit) !== 0) {
            placeDigit(cell, digit);
            recordUsage(
              'HS_BOX',
              recordSteps
                ? {
                    technique: 'HS_BOX',
                    level: 2,
                    weight: TECHNIQUE_INFO.HS_BOX.weight,
                    unitType: 'box',
                    unitIndex: b,
                    focusCells: [cell],
                    digits: [digit],
                    placements: [{ cell, digit }],
                    eliminations: [],
                    explanation: `Hidden Single (Box ${b + 1}): ${cellLabel(cell)} = ${digit}`,
                  }
                : undefined,
            );
            return true;
          }
        }
      }
    }
    return false;
  }

  // L2b: Hidden Single in Row, Col, or Diagonal
  function tryHiddenSingleLine(): boolean {
    const unitIndices = variant === 'diagonal' ? DIAGONAL_LINE_UNITS : CLASSIC_LINE_UNITS;
    for (let idx = 0; idx < unitIndices.length; idx++) {
      const u = unitIndices[idx]!;
      const cells = topo.units[u]!;
      let once = 0;
      let more = 0;
      for (let k = 0; k < 9; k++) {
        const m = cand[cells[k]!]!;
        more |= once & m;
        once |= m;
      }
      const singles = once & ~more;
      if (singles !== 0) {
        const bit = singles & -singles;
        const digit = LOWEST_DIGIT_512[bit] as Digit;
        const meta = topo.unitMeta[u]!;
        for (let k = 0; k < 9; k++) {
          const cell = cells[k]!;
          if ((cand[cell]! & bit) !== 0) {
            placeDigit(cell, digit);
            recordUsage(
              'HS_LINE',
              recordSteps
                ? {
                    technique: 'HS_LINE',
                    level: 2,
                    weight: TECHNIQUE_INFO.HS_LINE.weight,
                    unitType: meta.type,
                    unitIndex: meta.index,
                    focusCells: [cell],
                    digits: [digit],
                    placements: [{ cell, digit }],
                    eliminations: [],
                    explanation: `Hidden Single (${formatUnit(meta.type, meta.index)}): ${cellLabel(cell)} = ${digit}`,
                  }
                : undefined,
            );
            return true;
          }
        }
      }
    }
    return false;
  }

  // L3: Locked Candidates (Pointing: Box -> Line, Claiming: Line -> Box)
  function tryLockedCandidates(): boolean {
    // Part A: Pointing (Box -> Row / Col)
    for (let b = 0; b < 9; b++) {
      const box = BOX_CELLS[b]!;
      const br = Math.floor(b / 3) * 3;
      const bc = (b % 3) * 3;

      // Mini-rows inside box
      const r0 = cand[box[0]!]! | cand[box[1]!]! | cand[box[2]!]!;
      const r1 = cand[box[3]!]! | cand[box[4]!]! | cand[box[5]!]!;
      const r2 = cand[box[6]!]! | cand[box[7]!]! | cand[box[8]!]!;
      const lockedR0 = r0 & ~(r1 | r2);
      const lockedR1 = r1 & ~(r0 | r2);
      const lockedR2 = r2 & ~(r0 | r1);

      for (let mr = 0; mr < 3; mr++) {
        const locked = mr === 0 ? lockedR0 : mr === 1 ? lockedR1 : lockedR2;
        if (locked === 0) continue;
        const row = br + mr;
        const rowCells = ROW_CELLS[row]!;
        let outsideMask = 0;
        for (let c = 0; c < 9; c++) {
          if (c >= bc && c < bc + 3) continue;
          outsideMask |= cand[rowCells[c]!]!;
        }
        const elimBits = locked & outsideMask;
        if (elimBits !== 0) {
          const bit = elimBits & -elimBits;
          const digit = LOWEST_DIGIT_512[bit] as Digit;
          const elims: EliminationAction[] = [];
          for (let c = 0; c < 9; c++) {
            if (c >= bc && c < bc + 3) continue;
            const cell = rowCells[c]!;
            if ((cand[cell]! & bit) !== 0) {
              cand[cell]! ^= bit;
              if (recordSteps) elims.push({ cell, digits: [digit] });
            }
          }
          let step: SolveStep | undefined;
          if (recordSteps) {
            const focus: number[] = [];
            for (let offset = 0; offset < 3; offset++) {
              const cell = box[mr * 3 + offset]!;
              if ((cand[cell]! & bit) !== 0) focus.push(cell);
            }
            step = {
              technique: 'LOCKED',
              level: 3,
              weight: TECHNIQUE_INFO.LOCKED.weight,
              unitType: 'box',
              unitIndex: b,
              focusCells: focus,
              digits: [digit],
              placements: [],
              eliminations: elims,
              explanation: `Locked Candidates (Pointing): ${digit} in Box ${b + 1} (${formatCells(focus)}) locks Row ${row + 1}, eliminating ${formatElims(elims)}`,
            };
          }
          recordUsage('LOCKED', step);
          return true;
        }
      }

      // Mini-cols inside box
      const c0 = cand[box[0]!]! | cand[box[3]!]! | cand[box[6]!]!;
      const c1 = cand[box[1]!]! | cand[box[4]!]! | cand[box[7]!]!;
      const c2 = cand[box[2]!]! | cand[box[5]!]! | cand[box[8]!]!;
      const lockedC0 = c0 & ~(c1 | c2);
      const lockedC1 = c1 & ~(c0 | c2);
      const lockedC2 = c2 & ~(c0 | c1);

      for (let mc = 0; mc < 3; mc++) {
        const locked = mc === 0 ? lockedC0 : mc === 1 ? lockedC1 : lockedC2;
        if (locked === 0) continue;
        const col = bc + mc;
        const colCells = COL_CELLS[col]!;
        let outsideMask = 0;
        for (let r = 0; r < 9; r++) {
          if (r >= br && r < br + 3) continue;
          outsideMask |= cand[colCells[r]!]!;
        }
        const elimBits = locked & outsideMask;
        if (elimBits !== 0) {
          const bit = elimBits & -elimBits;
          const digit = LOWEST_DIGIT_512[bit] as Digit;
          const elims: EliminationAction[] = [];
          for (let r = 0; r < 9; r++) {
            if (r >= br && r < br + 3) continue;
            const cell = colCells[r]!;
            if ((cand[cell]! & bit) !== 0) {
              cand[cell]! ^= bit;
              if (recordSteps) elims.push({ cell, digits: [digit] });
            }
          }
          let step: SolveStep | undefined;
          if (recordSteps) {
            const focus: number[] = [];
            for (let offset = 0; offset < 3; offset++) {
              const cell = box[offset * 3 + mc]!;
              if ((cand[cell]! & bit) !== 0) focus.push(cell);
            }
            step = {
              technique: 'LOCKED',
              level: 3,
              weight: TECHNIQUE_INFO.LOCKED.weight,
              unitType: 'box',
              unitIndex: b,
              focusCells: focus,
              digits: [digit],
              placements: [],
              eliminations: elims,
              explanation: `Locked Candidates (Pointing): ${digit} in Box ${b + 1} (${formatCells(focus)}) locks Col ${col + 1}, eliminating ${formatElims(elims)}`,
            };
          }
          recordUsage('LOCKED', step);
          return true;
        }
      }
    }

    // Part B: Claiming (Row -> Box)
    for (let r = 0; r < 9; r++) {
      const row = ROW_CELLS[r]!;
      const s0 = cand[row[0]!]! | cand[row[1]!]! | cand[row[2]!]!;
      const s1 = cand[row[3]!]! | cand[row[4]!]! | cand[row[5]!]!;
      const s2 = cand[row[6]!]! | cand[row[7]!]! | cand[row[8]!]!;
      const lockedS0 = s0 & ~(s1 | s2);
      const lockedS1 = s1 & ~(s0 | s2);
      const lockedS2 = s2 & ~(s0 | s1);

      const band = Math.floor(r / 3);
      for (let stack = 0; stack < 3; stack++) {
        const locked = stack === 0 ? lockedS0 : stack === 1 ? lockedS1 : lockedS2;
        if (locked === 0) continue;
        const b = band * 3 + stack;
        const box = BOX_CELLS[b]!;
        let outsideMask = 0;
        for (let k = 0; k < 9; k++) {
          const cell = box[k]!;
          if (ROW_OF[cell] === r) continue;
          outsideMask |= cand[cell]!;
        }
        const elimBits = locked & outsideMask;
        if (elimBits !== 0) {
          const bit = elimBits & -elimBits;
          const digit = LOWEST_DIGIT_512[bit] as Digit;
          const elims: EliminationAction[] = [];
          for (let k = 0; k < 9; k++) {
            const cell = box[k]!;
            if (ROW_OF[cell] === r) continue;
            if ((cand[cell]! & bit) !== 0) {
              cand[cell]! ^= bit;
              if (recordSteps) elims.push({ cell, digits: [digit] });
            }
          }
          let step: SolveStep | undefined;
          if (recordSteps) {
            const focus: number[] = [];
            for (let offset = 0; offset < 3; offset++) {
              const cell = row[stack * 3 + offset]!;
              if ((cand[cell]! & bit) !== 0) focus.push(cell);
            }
            step = {
              technique: 'LOCKED',
              level: 3,
              weight: TECHNIQUE_INFO.LOCKED.weight,
              unitType: 'row',
              unitIndex: r,
              focusCells: focus,
              digits: [digit],
              placements: [],
              eliminations: elims,
              explanation: `Locked Candidates (Claiming): ${digit} in Row ${r + 1} (${formatCells(focus)}) claims Box ${b + 1}, eliminating ${formatElims(elims)}`,
            };
          }
          recordUsage('LOCKED', step);
          return true;
        }
      }
    }

    // Part C: Claiming (Col -> Box)
    for (let c = 0; c < 9; c++) {
      const col = COL_CELLS[c]!;
      const s0 = cand[col[0]!]! | cand[col[1]!]! | cand[col[2]!]!;
      const s1 = cand[col[3]!]! | cand[col[4]!]! | cand[col[5]!]!;
      const s2 = cand[col[6]!]! | cand[col[7]!]! | cand[col[8]!]!;
      const lockedS0 = s0 & ~(s1 | s2);
      const lockedS1 = s1 & ~(s0 | s2);
      const lockedS2 = s2 & ~(s0 | s1);

      const stack = Math.floor(c / 3);
      for (let band = 0; band < 3; band++) {
        const locked = band === 0 ? lockedS0 : band === 1 ? lockedS1 : lockedS2;
        if (locked === 0) continue;
        const b = band * 3 + stack;
        const box = BOX_CELLS[b]!;
        let outsideMask = 0;
        for (let k = 0; k < 9; k++) {
          const cell = box[k]!;
          if (COL_OF[cell] === c) continue;
          outsideMask |= cand[cell]!;
        }
        const elimBits = locked & outsideMask;
        if (elimBits !== 0) {
          const bit = elimBits & -elimBits;
          const digit = LOWEST_DIGIT_512[bit] as Digit;
          const elims: EliminationAction[] = [];
          for (let k = 0; k < 9; k++) {
            const cell = box[k]!;
            if (COL_OF[cell] === c) continue;
            if ((cand[cell]! & bit) !== 0) {
              cand[cell]! ^= bit;
              if (recordSteps) elims.push({ cell, digits: [digit] });
            }
          }
          let step: SolveStep | undefined;
          if (recordSteps) {
            const focus: number[] = [];
            for (let offset = 0; offset < 3; offset++) {
              const cell = col[band * 3 + offset]!;
              if ((cand[cell]! & bit) !== 0) focus.push(cell);
            }
            step = {
              technique: 'LOCKED',
              level: 3,
              weight: TECHNIQUE_INFO.LOCKED.weight,
              unitType: 'col',
              unitIndex: c,
              focusCells: focus,
              digits: [digit],
              placements: [],
              eliminations: elims,
              explanation: `Locked Candidates (Claiming): ${digit} in Col ${c + 1} (${formatCells(focus)}) claims Box ${b + 1}, eliminating ${formatElims(elims)}`,
            };
          }
          recordUsage('LOCKED', step);
          return true;
        }
      }
    }

    return false;
  }

  // L4: Naked Pair
  function tryNakedPair(): boolean {
    for (let u = 0; u < topo.unitCount; u++) {
      const cells = topo.units[u]!;
      let pairCount = 0;
      for (let k = 0; k < 9; k++) {
        const cell = cells[k]!;
        if (POPCOUNT_512[cand[cell]!] === 2) {
          scratchCells[pairCount++] = cell;
        }
      }
      if (pairCount < 2) continue;

      for (let i = 0; i < pairCount - 1; i++) {
        const c1 = scratchCells[i]!;
        const mask = cand[c1]!;
        for (let j = i + 1; j < pairCount; j++) {
          const c2 = scratchCells[j]!;
          if (cand[c2] !== mask) continue;

          let changed = false;
          const elims: EliminationAction[] = [];
          for (let k = 0; k < 9; k++) {
            const other = cells[k]!;
            if (other === c1 || other === c2) continue;
            const removed = cand[other]! & mask;
            if (removed !== 0) {
              cand[other]! ^= removed;
              changed = true;
              if (recordSteps) {
                elims.push({ cell: other, digits: maskToDigits(removed) });
              }
            }
          }

          if (changed) {
            const meta = topo.unitMeta[u]!;
            const digits = recordSteps ? maskToDigits(mask) : [];
            recordUsage(
              'NP',
              recordSteps
                ? {
                    technique: 'NP',
                    level: 4,
                    weight: TECHNIQUE_INFO.NP.weight,
                    unitType: meta.type,
                    unitIndex: meta.index,
                    focusCells: [c1, c2],
                    digits,
                    placements: [],
                    eliminations: elims,
                    explanation: `Naked Pair {${digits.join(',')}} at ${cellLabel(c1)}, ${cellLabel(c2)} in ${formatUnit(meta.type, meta.index)}, eliminating ${formatElims(elims)}`,
                  }
                : undefined,
            );
            return true;
          }
        }
      }
    }
    return false;
  }

  // L5: Hidden Pair
  function tryHiddenPair(): boolean {
    for (let u = 0; u < topo.unitCount; u++) {
      const cells = topo.units[u]!;
      posMask.fill(0);
      for (let k = 0; k < 9; k++) {
        let m = cand[cells[k]!]!;
        const posBit = 1 << k;
        while (m !== 0) {
          const bit = m & -m;
          m ^= bit;
          const d = LOWEST_DIGIT_512[bit]!;
          posMask[d]! |= posBit;
        }
      }

      let dCount = 0;
      for (let d = 1; d <= 9; d++) {
        if (POPCOUNT_512[posMask[d]!] === 2) {
          candDigits[dCount++] = d;
        }
      }
      if (dCount < 2) continue;

      for (let i = 0; i < dCount - 1; i++) {
        const d1 = candDigits[i]! as Digit;
        const pMask = posMask[d1]!;
        for (let j = i + 1; j < dCount; j++) {
          const d2 = candDigits[j]! as Digit;
          if (posMask[d2] !== pMask) continue;

          const keepMask = DIGIT_BIT[d1]! | DIGIT_BIT[d2]!;
          const clearMask = ALL_CANDIDATES & ~keepMask;

          // Extract the 2 cell positions from pMask
          const pBit1 = pMask & -pMask;
          const pBit2 = pMask ^ pBit1;
          const c1 = cells[LOWEST_DIGIT_512[pBit1]! - 1]!;
          const c2 = cells[LOWEST_DIGIT_512[pBit2]! - 1]!;

          const rem1 = cand[c1]! & clearMask;
          const rem2 = cand[c2]! & clearMask;
          if (rem1 === 0 && rem2 === 0) continue;

          const elims: EliminationAction[] = [];
          if (rem1 !== 0) {
            cand[c1]! &= keepMask;
            if (recordSteps) elims.push({ cell: c1, digits: maskToDigits(rem1) });
          }
          if (rem2 !== 0) {
            cand[c2]! &= keepMask;
            if (recordSteps) elims.push({ cell: c2, digits: maskToDigits(rem2) });
          }

          const meta = topo.unitMeta[u]!;
          recordUsage(
            'HP',
            recordSteps
              ? {
                  technique: 'HP',
                  level: 5,
                  weight: TECHNIQUE_INFO.HP.weight,
                  unitType: meta.type,
                  unitIndex: meta.index,
                  focusCells: [c1, c2],
                  digits: [d1, d2],
                  placements: [],
                  eliminations: elims,
                  explanation: `Hidden Pair {${d1},${d2}} at ${cellLabel(c1)}, ${cellLabel(c2)} in ${formatUnit(meta.type, meta.index)}, eliminating ${formatElims(elims)}`,
                }
              : undefined,
          );
          return true;
        }
      }
    }
    return false;
  }

  // L6: Naked Triple
  function tryNakedTriple(): boolean {
    for (let u = 0; u < topo.unitCount; u++) {
      const cells = topo.units[u]!;
      let cnt = 0;
      for (let k = 0; k < 9; k++) {
        const cell = cells[k]!;
        const pc = POPCOUNT_512[cand[cell]!]!;
        if (pc === 2 || pc === 3) {
          scratchCells[cnt++] = cell;
        }
      }
      if (cnt < 3) continue;

      for (let i = 0; i < cnt - 2; i++) {
        const c1 = scratchCells[i]!;
        const m1 = cand[c1]!;
        for (let j = i + 1; j < cnt - 1; j++) {
          const c2 = scratchCells[j]!;
          const m12 = m1 | cand[c2]!;
          if (POPCOUNT_512[m12]! > 3) continue;
          for (let l = j + 1; l < cnt; l++) {
            const c3 = scratchCells[l]!;
            const union = m12 | cand[c3]!;
            if (POPCOUNT_512[union] !== 3) continue;

            let changed = false;
            const elims: EliminationAction[] = [];
            for (let k = 0; k < 9; k++) {
              const other = cells[k]!;
              if (other === c1 || other === c2 || other === c3) continue;
              const removed = cand[other]! & union;
              if (removed !== 0) {
                cand[other]! ^= removed;
                changed = true;
                if (recordSteps) {
                  elims.push({ cell: other, digits: maskToDigits(removed) });
                }
              }
            }

            if (changed) {
              const meta = topo.unitMeta[u]!;
              const digits = recordSteps ? maskToDigits(union) : [];
              recordUsage(
                'NT',
                recordSteps
                  ? {
                      technique: 'NT',
                      level: 6,
                      weight: TECHNIQUE_INFO.NT.weight,
                      unitType: meta.type,
                      unitIndex: meta.index,
                      focusCells: [c1, c2, c3],
                      digits,
                      placements: [],
                      eliminations: elims,
                      explanation: `Naked Triple {${digits.join(',')}} at ${cellLabel(c1)}, ${cellLabel(c2)}, ${cellLabel(c3)} in ${formatUnit(meta.type, meta.index)}, eliminating ${formatElims(elims)}`,
                    }
                  : undefined,
              );
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  // L7: Hidden Triple
  function tryHiddenTriple(): boolean {
    for (let u = 0; u < topo.unitCount; u++) {
      const cells = topo.units[u]!;
      posMask.fill(0);
      for (let k = 0; k < 9; k++) {
        let m = cand[cells[k]!]!;
        const posBit = 1 << k;
        while (m !== 0) {
          const bit = m & -m;
          m ^= bit;
          const d = LOWEST_DIGIT_512[bit]!;
          posMask[d]! |= posBit;
        }
      }

      let dCount = 0;
      for (let d = 1; d <= 9; d++) {
        const pc = POPCOUNT_512[posMask[d]!]!;
        if (pc === 2 || pc === 3) {
          candDigits[dCount++] = d;
        }
      }
      if (dCount < 3) continue;

      for (let i = 0; i < dCount - 2; i++) {
        const d1 = candDigits[i]! as Digit;
        const p1 = posMask[d1]!;
        for (let j = i + 1; j < dCount - 1; j++) {
          const d2 = candDigits[j]! as Digit;
          const p12 = p1 | posMask[d2]!;
          if (POPCOUNT_512[p12]! > 3) continue;
          for (let l = j + 1; l < dCount; l++) {
            const d3 = candDigits[l]! as Digit;
            const pUnion = p12 | posMask[d3]!;
            if (POPCOUNT_512[pUnion] !== 3) continue;

            const keepMask = DIGIT_BIT[d1]! | DIGIT_BIT[d2]! | DIGIT_BIT[d3]!;
            const clearMask = ALL_CANDIDATES & ~keepMask;

            let changed = false;
            const focus: number[] = [];
            const elims: EliminationAction[] = [];
            let pm = pUnion;
            while (pm !== 0) {
              const pBit = pm & -pm;
              pm ^= pBit;
              const cell = cells[LOWEST_DIGIT_512[pBit]! - 1]!;
              if (recordSteps) focus.push(cell);
              const removed = cand[cell]! & clearMask;
              if (removed !== 0) {
                cand[cell]! &= keepMask;
                changed = true;
                if (recordSteps) {
                  elims.push({ cell, digits: maskToDigits(removed) });
                }
              }
            }

            if (changed) {
              const meta = topo.unitMeta[u]!;
              recordUsage(
                'HT',
                recordSteps
                  ? {
                      technique: 'HT',
                      level: 7,
                      weight: TECHNIQUE_INFO.HT.weight,
                      unitType: meta.type,
                      unitIndex: meta.index,
                      focusCells: focus,
                      digits: [d1, d2, d3],
                      placements: [],
                      eliminations: elims,
                      explanation: `Hidden Triple {${d1},${d2},${d3}} at ${formatCells(focus)} in ${formatUnit(meta.type, meta.index)}, eliminating ${formatElims(elims)}`,
                    }
                  : undefined,
              );
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  // L8: X-Wing (Row-based and Col-based)
  function tryXWing(): boolean {
    for (let d = 1; d <= 9; d++) {
      const bit = DIGIT_BIT[d]!;
      const digit = d as Digit;

      // Row-based X-Wing
      let rCount = 0;
      for (let r = 0; r < 9; r++) {
        let mask = 0;
        const base = r * 9;
        for (let c = 0; c < 9; c++) {
          if ((cand[base + c]! & bit) !== 0) mask |= 1 << c;
        }
        if (POPCOUNT_512[mask] === 2) {
          lineIndices[rCount] = r;
          lineMasks[rCount] = mask;
          rCount++;
        }
      }
      if (rCount >= 2) {
        for (let i = 0; i < rCount - 1; i++) {
          const r1 = lineIndices[i]!;
          const m = lineMasks[i]!;
          for (let j = i + 1; j < rCount; j++) {
            if (lineMasks[j] !== m) continue;
            const r2 = lineIndices[j]!;
            const b1 = m & -m;
            const b2 = m ^ b1;
            const c1 = LOWEST_DIGIT_512[b1]! - 1;
            const c2 = LOWEST_DIGIT_512[b2]! - 1;

            let changed = false;
            const elims: EliminationAction[] = [];
            for (let r = 0; r < 9; r++) {
              if (r === r1 || r === r2) continue;
              const cell1 = r * 9 + c1;
              if ((cand[cell1]! & bit) !== 0) {
                cand[cell1]! ^= bit;
                changed = true;
                if (recordSteps) elims.push({ cell: cell1, digits: [digit] });
              }
              const cell2 = r * 9 + c2;
              if ((cand[cell2]! & bit) !== 0) {
                cand[cell2]! ^= bit;
                changed = true;
                if (recordSteps) elims.push({ cell: cell2, digits: [digit] });
              }
            }
            if (changed) {
              const focus = [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2];
              recordUsage(
                'XW',
                recordSteps
                  ? {
                      technique: 'XW',
                      level: 8,
                      weight: TECHNIQUE_INFO.XW.weight,
                      focusCells: focus,
                      digits: [digit],
                      placements: [],
                      eliminations: elims,
                      explanation: `X-Wing on ${digit} in Rows ${r1 + 1},${r2 + 1} & Cols ${c1 + 1},${c2 + 1}, eliminating ${formatElims(elims)}`,
                    }
                  : undefined,
              );
              return true;
            }
          }
        }
      }

      // Col-based X-Wing
      let cCount = 0;
      for (let c = 0; c < 9; c++) {
        let mask = 0;
        for (let r = 0; r < 9; r++) {
          if ((cand[r * 9 + c]! & bit) !== 0) mask |= 1 << r;
        }
        if (POPCOUNT_512[mask] === 2) {
          lineIndices[cCount] = c;
          lineMasks[cCount] = mask;
          cCount++;
        }
      }
      if (cCount >= 2) {
        for (let i = 0; i < cCount - 1; i++) {
          const c1 = lineIndices[i]!;
          const m = lineMasks[i]!;
          for (let j = i + 1; j < cCount; j++) {
            if (lineMasks[j] !== m) continue;
            const c2 = lineIndices[j]!;
            const b1 = m & -m;
            const b2 = m ^ b1;
            const r1 = LOWEST_DIGIT_512[b1]! - 1;
            const r2 = LOWEST_DIGIT_512[b2]! - 1;

            let changed = false;
            const elims: EliminationAction[] = [];
            for (let c = 0; c < 9; c++) {
              if (c === c1 || c === c2) continue;
              const cell1 = r1 * 9 + c;
              if ((cand[cell1]! & bit) !== 0) {
                cand[cell1]! ^= bit;
                changed = true;
                if (recordSteps) elims.push({ cell: cell1, digits: [digit] });
              }
              const cell2 = r2 * 9 + c;
              if ((cand[cell2]! & bit) !== 0) {
                cand[cell2]! ^= bit;
                changed = true;
                if (recordSteps) elims.push({ cell: cell2, digits: [digit] });
              }
            }
            if (changed) {
              const focus = [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2];
              recordUsage(
                'XW',
                recordSteps
                  ? {
                      technique: 'XW',
                      level: 8,
                      weight: TECHNIQUE_INFO.XW.weight,
                      focusCells: focus,
                      digits: [digit],
                      placements: [],
                      eliminations: elims,
                      explanation: `X-Wing on ${digit} in Cols ${c1 + 1},${c2 + 1} & Rows ${r1 + 1},${r2 + 1}, eliminating ${formatElims(elims)}`,
                    }
                  : undefined,
              );
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  // L9: XY-Wing (Y-Wing)
  function tryXYWing(): boolean {
    let bvCount = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (POPCOUNT_512[cand[i]!] === 2) {
        bivalues[bvCount++] = i;
      }
    }
    if (bvCount < 3) return false;

    for (let pi = 0; pi < bvCount; pi++) {
      const pivot = bivalues[pi]!;
      const pMask = cand[pivot]!;
      const xBit = pMask & -pMask;
      const yBit = pMask ^ xBit;
      const pivotRow = pivot * GRID_SIZE;

      // Find bivalue peers of pivot sharing exactly X or exactly Y
      for (let i = 0; i < bvCount; i++) {
        if (i === pi) continue;
        const w1 = bivalues[i]!;
        if (topo.isPeer[pivotRow + w1] === 0) continue;
        const m1 = cand[w1]!;
        if ((m1 & xBit) === 0 || (m1 & yBit) !== 0) continue;
        const zBit = m1 ^ xBit; // must be single bit since popcount(m1) === 2

        const neededM2 = yBit | zBit;
        const w1Row = w1 * GRID_SIZE;

        for (let j = 0; j < bvCount; j++) {
          if (j === pi || j === i) continue;
          const w2 = bivalues[j]!;
          if (cand[w2] !== neededM2) continue;
          if (topo.isPeer[pivotRow + w2] === 0) continue;

          // Eliminate zBit from all cells seeing both w1 and w2
          let changed = false;
          const elims: EliminationAction[] = [];
          const w2Peers = topo.peers[w2]!;
          for (let k = 0; k < w2Peers.length; k++) {
            const target = w2Peers[k]!;
            if (target === pivot || target === w1) continue;
            if (topo.isPeer[w1Row + target] === 0) continue;
            if ((cand[target]! & zBit) !== 0) {
              cand[target]! ^= zBit;
              changed = true;
              if (recordSteps) {
                elims.push({ cell: target, digits: [LOWEST_DIGIT_512[zBit] as Digit] });
              }
            }
          }

          if (changed) {
            const xD = LOWEST_DIGIT_512[xBit] as Digit;
            const yD = LOWEST_DIGIT_512[yBit] as Digit;
            const zD = LOWEST_DIGIT_512[zBit] as Digit;
            recordUsage(
              'XYW',
              recordSteps
                ? {
                    technique: 'XYW',
                    level: 9,
                    weight: TECHNIQUE_INFO.XYW.weight,
                    focusCells: [pivot, w1, w2],
                    digits: [xD, yD, zD],
                    placements: [],
                    eliminations: elims,
                    explanation: `XY-Wing pivot ${cellLabel(pivot)} {${xD},${yD}} with wings ${cellLabel(w1)} {${xD},${zD}} & ${cellLabel(w2)} {${yD},${zD}}, eliminating ${formatElims(elims)}`,
                  }
                : undefined,
            );
            return true;
          }
        }
      }
    }
    return false;
  }

  // L10: Swordfish (Row-based and Col-based)
  function trySwordfish(): boolean {
    for (let d = 1; d <= 9; d++) {
      const bit = DIGIT_BIT[d]!;
      const digit = d as Digit;

      // Row-based Swordfish
      let rCount = 0;
      for (let r = 0; r < 9; r++) {
        let mask = 0;
        const base = r * 9;
        for (let c = 0; c < 9; c++) {
          if ((cand[base + c]! & bit) !== 0) mask |= 1 << c;
        }
        const pc = POPCOUNT_512[mask]!;
        if (pc === 2 || pc === 3) {
          lineIndices[rCount] = r;
          lineMasks[rCount] = mask;
          rCount++;
        }
      }
      if (rCount >= 3) {
        for (let i = 0; i < rCount - 2; i++) {
          const r1 = lineIndices[i]!;
          const m1 = lineMasks[i]!;
          for (let j = i + 1; j < rCount - 1; j++) {
            const r2 = lineIndices[j]!;
            const m12 = m1 | lineMasks[j]!;
            if (POPCOUNT_512[m12]! > 3) continue;
            for (let l = j + 1; l < rCount; l++) {
              const r3 = lineIndices[l]!;
              const colUnion = m12 | lineMasks[l]!;
              if (POPCOUNT_512[colUnion] !== 3) continue;

              // Extract the 3 columns
              const b1 = colUnion & -colUnion;
              const rem1 = colUnion ^ b1;
              const b2 = rem1 & -rem1;
              const b3 = rem1 ^ b2;
              const c1 = LOWEST_DIGIT_512[b1]! - 1;
              const c2 = LOWEST_DIGIT_512[b2]! - 1;
              const c3 = LOWEST_DIGIT_512[b3]! - 1;

              let changed = false;
              const elims: EliminationAction[] = [];
              for (let r = 0; r < 9; r++) {
                if (r === r1 || r === r2 || r === r3) continue;
                for (const col of [c1, c2, c3]) {
                  const cell = r * 9 + col;
                  if ((cand[cell]! & bit) !== 0) {
                    cand[cell]! ^= bit;
                    changed = true;
                    if (recordSteps) elims.push({ cell, digits: [digit] });
                  }
                }
              }

              if (changed) {
                const focus: number[] = [];
                if (recordSteps) {
                  for (const r of [r1, r2, r3]) {
                    for (const c of [c1, c2, c3]) {
                      const cell = r * 9 + c;
                      if ((cand[cell]! & bit) !== 0) focus.push(cell);
                    }
                  }
                }
                recordUsage(
                  'SF',
                  recordSteps
                    ? {
                        technique: 'SF',
                        level: 10,
                        weight: TECHNIQUE_INFO.SF.weight,
                        focusCells: focus,
                        digits: [digit],
                        placements: [],
                        eliminations: elims,
                        explanation: `Swordfish on ${digit} in Rows ${r1 + 1},${r2 + 1},${r3 + 1} & Cols ${c1 + 1},${c2 + 1},${c3 + 1}, eliminating ${formatElims(elims)}`,
                      }
                    : undefined,
                );
                return true;
              }
            }
          }
        }
      }

      // Col-based Swordfish
      let cCount = 0;
      for (let c = 0; c < 9; c++) {
        let mask = 0;
        for (let r = 0; r < 9; r++) {
          if ((cand[r * 9 + c]! & bit) !== 0) mask |= 1 << r;
        }
        const pc = POPCOUNT_512[mask]!;
        if (pc === 2 || pc === 3) {
          lineIndices[cCount] = c;
          lineMasks[cCount] = mask;
          cCount++;
        }
      }
      if (cCount >= 3) {
        for (let i = 0; i < cCount - 2; i++) {
          const c1 = lineIndices[i]!;
          const m1 = lineMasks[i]!;
          for (let j = i + 1; j < cCount - 1; j++) {
            const c2 = lineIndices[j]!;
            const m12 = m1 | lineMasks[j]!;
            if (POPCOUNT_512[m12]! > 3) continue;
            for (let l = j + 1; l < cCount; l++) {
              const c3 = lineIndices[l]!;
              const rowUnion = m12 | lineMasks[l]!;
              if (POPCOUNT_512[rowUnion] !== 3) continue;

              const b1 = rowUnion & -rowUnion;
              const rem1 = rowUnion ^ b1;
              const b2 = rem1 & -rem1;
              const b3 = rem1 ^ b2;
              const r1 = LOWEST_DIGIT_512[b1]! - 1;
              const r2 = LOWEST_DIGIT_512[b2]! - 1;
              const r3 = LOWEST_DIGIT_512[b3]! - 1;

              let changed = false;
              const elims: EliminationAction[] = [];
              for (let c = 0; c < 9; c++) {
                if (c === c1 || c === c2 || c === c3) continue;
                for (const row of [r1, r2, r3]) {
                  const cell = row * 9 + c;
                  if ((cand[cell]! & bit) !== 0) {
                    cand[cell]! ^= bit;
                    changed = true;
                    if (recordSteps) elims.push({ cell, digits: [digit] });
                  }
                }
              }

              if (changed) {
                const focus: number[] = [];
                if (recordSteps) {
                  for (const r of [r1, r2, r3]) {
                    for (const c of [c1, c2, c3]) {
                      const cell = r * 9 + c;
                      if ((cand[cell]! & bit) !== 0) focus.push(cell);
                    }
                  }
                }
                recordUsage(
                  'SF',
                  recordSteps
                    ? {
                        technique: 'SF',
                        level: 10,
                        weight: TECHNIQUE_INFO.SF.weight,
                        focusCells: focus,
                        digits: [digit],
                        placements: [],
                        eliminations: elims,
                        explanation: `Swordfish on ${digit} in Cols ${c1 + 1},${c2 + 1},${c3 + 1} & Rows ${r1 + 1},${r2 + 1},${r3 + 1}, eliminating ${formatElims(elims)}`,
                      }
                    : undefined,
                );
                return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  let iterations = 0;
  let stalled = false;
  let contradictionCells: number[] = [];

  while (emptyCount > 0 && iterations < maxSteps) {
    // Check for empty-candidate contradiction before applying any step
    contradictionCells = collectContradictionCells(grid, cand, topo);
    if (contradictionCells.length > 0) {
      break;
    }

    const prevEmptyCount = emptyCount;
    iterations++;
    const progressed =
      tryNakedSingle() ||
      tryHiddenSingleBox() ||
      tryHiddenSingleLine() ||
      tryLockedCandidates() ||
      tryNakedPair() ||
      tryHiddenPair() ||
      tryNakedTriple() ||
      tryHiddenTriple() ||
      tryXWing() ||
      tryXYWing() ||
      trySwordfish();

    if (!progressed) {
      stalled = true;
      break;
    }

    const placedInStep = emptyCount < prevEmptyCount;

    if (stopOnFirstStep || (stopOnFirstPlacement && placedInStep)) {
      contradictionCells = collectContradictionCells(grid, cand, topo);
      break;
    }
  }

  const solved = emptyCount === 0;
  const hasContradiction = contradictionCells.length > 0;
  const earlyExitMode = stopOnFirstStep || stopOnFirstPlacement;
  const requiresGuess =
    !solved &&
    !hasContradiction &&
    !earlyExitMode &&
    stalled;

  // Compute bottleneck cells (empty cells with minimum candidate count >= 2 at stall)
  const bottleneckCells: number[] = [];
  if (!solved) {
    let minCand = 10;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid[i] === 0) {
        const pc = POPCOUNT_512[cand[i]!]!;
        if (pc >= 2 && pc < minCand) {
          minCand = pc;
        }
      }
    }
    if (minCand < 10) {
      for (let i = 0; i < GRID_SIZE; i++) {
        if (grid[i] === 0 && POPCOUNT_512[cand[i]!] === minCand) {
          bottleneckCells.push(i);
        }
      }
    }
  }

  if (requiresGuess) {
    recordUsage(
      'GUESS',
      recordSteps
        ? {
            technique: 'GUESS',
            level: 99,
            weight: TECHNIQUE_INFO.GUESS.weight,
            focusCells: bottleneckCells.slice(0, 3),
            digits: [],
            placements: [],
            eliminations: [],
            explanation: `Beyond L10 (Swordfish): stalled with ${emptyCount} empty cells remaining`,
          }
        : undefined,
    );
  }

  return {
    solved,
    requiresGuess,
    hasContradiction,
    contradictionCells,
    flag: requiresGuess ? 'G' : 'L',
    maxTech,
    maxLevel: TECHNIQUE_INFO[maxTech].level,
    score,
    techCounts,
    steps,
    finalGrid: grid,
    finalCandidates: cand,
    stuckCellCount: emptyCount,
    bottleneckCells,
  };
}

/**
 * Returns the next structured human hint state for a board (optionally continuing
 * from caller-provided `initialCandidates`):
 *   - 'conflict': board has duplicate digits in a row/col/box
 *   - 'solved': board is already complete with no conflicts
 *   - 'contradiction': at least one empty cell has 0 legal candidates
 *   - 'step': next single L1..L10 step with updated candidates
 *   - 'stuck': no L1..L10 step applies (requires guessing / beyond L10)
 */
export function getNextHumanHint(
  input: string | Uint8Array,
  initialCandidates?: Uint16Array,
  variant: SudokuVariant = 'classic',
): HumanHintResult {
  const grid = parseInputGrid(input);
  const conflictCells = findBoardConflicts(grid, variant);
  if (conflictCells.length > 0) {
    return {
      status: 'conflict',
      conflictCells,
      message: `Duplicate digit conflict at ${formatCells(conflictCells)}`,
    };
  }

  let hasEmpty = false;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      hasEmpty = true;
      break;
    }
  }
  if (!hasEmpty) {
    return { status: 'solved' };
  }

  const res = humanSolve(grid, {
    variant,
    recordSteps: true,
    stopOnFirstStep: true,
    initialCandidates,
  });

  if (res.hasContradiction) {
    return {
      status: 'contradiction',
      contradictionCells: res.contradictionCells,
      candidates: res.finalCandidates,
    };
  }

  const firstStep = res.steps[0];
  if (firstStep && firstStep.technique !== 'GUESS') {
    return {
      status: 'step',
      step: firstStep,
      candidates: res.finalCandidates,
    };
  }

  return {
    status: 'stuck',
    bottleneckCells: res.bottleneckCells,
    candidates: res.finalCandidates,
  };
}

/**
 * Advances logical elimination steps continuously until a placement step is reached
 * (or until the board is solved, hits a contradiction, has an initial conflict, or stalls).
 */
export function getNextPlacementChain(
  input: string | Uint8Array,
  initialCandidates?: Uint16Array,
  variant: SudokuVariant = 'classic',
): PlacementChainResult {
  const grid = parseInputGrid(input);
  const conflictCells = findBoardConflicts(grid, variant);
  if (conflictCells.length > 0) {
    return {
      status: 'conflict',
      conflictCells,
      message: `Duplicate digit conflict at ${formatCells(conflictCells)}`,
      steps: [],
    };
  }

  let hasEmpty = false;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) {
      hasEmpty = true;
      break;
    }
  }
  if (!hasEmpty) {
    return { status: 'solved', steps: [] };
  }

  const res = humanSolve(grid, {
    variant,
    recordSteps: true,
    stopOnFirstPlacement: true,
    initialCandidates,
  });

  if (res.hasContradiction) {
    return {
      status: 'contradiction',
      steps: res.steps,
      contradictionCells: res.contradictionCells,
      candidates: res.finalCandidates,
    };
  }

  const lastStep = res.steps[res.steps.length - 1];
  if (lastStep && lastStep.placements.length > 0) {
    return {
      status: 'placement',
      steps: res.steps,
      eliminationSteps: res.steps.slice(0, -1),
      placementStep: lastStep,
      placement: lastStep.placements[0]!,
      candidates: res.finalCandidates,
    };
  }

  return {
    status: 'stuck',
    steps: res.steps,
    bottleneckCells: res.bottleneckCells,
    candidates: res.finalCandidates,
  };
}
