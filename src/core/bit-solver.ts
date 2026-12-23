import {
  ALL_CANDIDATES,
  BOX_OF,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  POPCOUNT_512,
  ROW_OF,
} from './constants.ts';
import type { BitSolveResult, SudokuVariant } from './types.ts';
import { ON_ANTI_DIAG, ON_MAIN_DIAG, getTopology } from './variants.ts';

const MAX_UNITS = 29;
const CELL_BOX_U = new Uint8Array(GRID_SIZE);
const CELL_ROW_U = new Uint8Array(GRID_SIZE);
const CELL_COL_U = new Uint8Array(GRID_SIZE);
for (let i = 0; i < GRID_SIZE; i++) {
  CELL_BOX_U[i] = BOX_OF[i]!;
  CELL_ROW_U[i] = 9 + ROW_OF[i]!;
  CELL_COL_U[i] = 18 + COL_OF[i]!;
}

const MAX_SEARCH_DEPTH = GRID_SIZE + 1;

interface SolverWorkspace {
  readonly candStack: Uint16Array;
  readonly gridStack: Uint8Array;
  readonly usedStack: Uint16Array;
  readonly singleQueue: Uint8Array;
}

function createSolverWorkspace(): SolverWorkspace {
  return {
    candStack: new Uint16Array(MAX_SEARCH_DEPTH * GRID_SIZE),
    gridStack: new Uint8Array(MAX_SEARCH_DEPTH * GRID_SIZE),
    usedStack: new Uint16Array(MAX_SEARCH_DEPTH * MAX_UNITS),
    singleQueue: new Uint8Array(128),
  };
}

const SHARED_WORKSPACE = createSolverWorkspace();
let sharedWorkspaceInUse = false;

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

/**
 * 9-bit bitmask constraint-propagation + MRV backtracking solver:
 * - Propagates Naked Singles, dirty-unit Hidden Singles (with unit dead-end detection),
 *   and Box->Line Locked Candidates before branching on the minimum-candidate cell.
 * - Reuses a guarded preallocated workspace to avoid per-node heap allocations while
 *   remaining safe under re-entrant calls.
 * - Detects malformed input and initial row/col/box(/diagonal) conflicts.
 * - Supports `limit` (default 2) for uniqueness verification and `variant` (default 'classic').
 */
export function solveBitmask(
  input: string | Uint8Array,
  limit = 2,
  variant: SudokuVariant = 'classic',
): BitSolveResult {
  if (limit < 1) {
    throw new RangeError(`limit must be >= 1, got ${limit}`);
  }

  const topo = getTopology(variant);
  const unitCount = topo.unitCount;
  const unitsFlat = topo.boxFirstUnitsFlat;
  const peersFlat = topo.peersFlat;
  const peersOffset = topo.peersOffset;
  const peersCount = topo.peersCount;
  const cellUnitBits = topo.cellUnitBits;
  const isDiag = variant === 'diagonal';

  const ws = sharedWorkspaceInUse ? createSolverWorkspace() : SHARED_WORKSPACE;
  const usingShared = ws === SHARED_WORKSPACE;
  if (usingShared) {
    sharedWorkspaceInUse = true;
  }

  try {
    const { candStack, gridStack, usedStack, singleQueue } = ws;
    const grid0 = gridStack.subarray(0, GRID_SIZE);

    // 1. Validate format & digits across all 81 cells before checking board conflicts
    if (typeof input === 'string') {
      if (input.length !== GRID_SIZE) {
        return {
          status: 'invalid',
          solutionCount: 0,
          solution: null,
          solutionString: null,
          error: 'Invalid puzzle format: expected 81 digits (0-9)',
        };
      }
      for (let i = 0; i < GRID_SIZE; i++) {
        const d = input.charCodeAt(i) - 48;
        if (d < 0 || d > 9) {
          return {
            status: 'invalid',
            solutionCount: 0,
            solution: null,
            solutionString: null,
            error: 'Invalid puzzle format: expected 81 digits (0-9)',
          };
        }
        grid0[i] = d;
      }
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
      for (let i = 0; i < GRID_SIZE; i++) {
        const v = input[i]!;
        if (v > 9) {
          return {
            status: 'invalid',
            solutionCount: 0,
            solution: null,
            solutionString: null,
            error: `Invalid digit ${v} at cell ${i}`,
          };
        }
        grid0[i] = v;
      }
    }

    // 2. Build unit placed-digit masks & detect initial row/col/box(/diagonal) conflicts
    const used0 = usedStack.subarray(0, unitCount);
    used0.fill(0);
    let emptyCount = 0;

    for (let i = 0; i < GRID_SIZE; i++) {
      const v = grid0[i]!;
      if (v === 0) {
        emptyCount++;
        continue;
      }
      const bu = CELL_BOX_U[i]!;
      const ru = CELL_ROW_U[i]!;
      const cu = CELL_COL_U[i]!;
      const bit = DIGIT_BIT[v]!;
      let seenMask = used0[bu]! | used0[ru]! | used0[cu]!;
      if (isDiag) {
        if (ON_MAIN_DIAG[i] === 1) seenMask |= used0[27]!;
        if (ON_ANTI_DIAG[i] === 1) seenMask |= used0[28]!;
      }
      if ((seenMask & bit) !== 0) {
        const r = ROW_OF[i]!;
        const c = COL_OF[i]!;
        return {
          status: 'invalid',
          solutionCount: 0,
          solution: null,
          solutionString: null,
          error: `Initial conflict for digit ${v} at cell ${i} (R${r + 1}C${c + 1})`,
        };
      }
      used0[bu]! |= bit;
      used0[ru]! |= bit;
      used0[cu]! |= bit;
      if (isDiag) {
        if (ON_MAIN_DIAG[i] === 1) used0[27]! |= bit;
        if (ON_ANTI_DIAG[i] === 1) used0[28]! |= bit;
      }
    }

    if (emptyCount === 0) {
      const sol = new Uint8Array(grid0);
      return {
        status: limit === 1 ? 'found' : 'unique',
        solutionCount: 1,
        solution: sol,
        solutionString: gridToString(sol),
      };
    }

    // 3. Populate initial legal candidates & seed Naked Single queue
    const cand0 = candStack.subarray(0, GRID_SIZE);
    let qHead = 0;
    let qTail = 0;

    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid0[i] !== 0) {
        cand0[i] = 0;
        continue;
      }
      let usedMask = used0[CELL_BOX_U[i]!]! | used0[CELL_ROW_U[i]!]! | used0[CELL_COL_U[i]!]!;
      if (isDiag) {
        if (ON_MAIN_DIAG[i] === 1) usedMask |= used0[27]!;
        if (ON_ANTI_DIAG[i] === 1) usedMask |= used0[28]!;
      }
      const mask = ALL_CANDIDATES & ~usedMask;
      if (mask === 0) {
        return {
          status: 'none',
          solutionCount: 0,
          solution: null,
          solutionString: null,
        };
      }
      cand0[i] = mask;
      if ((mask & (mask - 1)) === 0) {
        singleQueue[qTail++] = i;
      }
    }

    let dirtyUnits = topo.allUnitsMask;
    let solutionCount = 0;
    let firstSolution: Uint8Array | null = null;

    function assign(
      cand: Uint16Array,
      grid: Uint8Array,
      used: Uint16Array,
      cell: number,
      bit: number,
    ): boolean {
      const bu = CELL_BOX_U[cell]!;
      const ru = CELL_ROW_U[cell]!;
      const cu = CELL_COL_U[cell]!;
      let seenMask = used[bu]! | used[ru]! | used[cu]!;
      if (isDiag) {
        if (ON_MAIN_DIAG[cell] === 1) seenMask |= used[27]!;
        if (ON_ANTI_DIAG[cell] === 1) seenMask |= used[28]!;
      }
      if ((seenMask & bit) !== 0) return false;
      used[bu]! |= bit;
      used[ru]! |= bit;
      used[cu]! |= bit;
      if (isDiag) {
        if (ON_MAIN_DIAG[cell] === 1) used[27]! |= bit;
        if (ON_ANTI_DIAG[cell] === 1) used[28]! |= bit;
      }
      grid[cell] = LOWEST_DIGIT_512[bit]!;
      cand[cell] = 0;
      emptyCount--;
      dirtyUnits |= cellUnitBits[cell]!;

      const pBase = peersOffset[cell]!;
      const pLen = peersCount[cell]!;
      const clear = ~bit;
      for (let k = 0; k < pLen; k++) {
        const p = peersFlat[pBase + k]!;
        const m = cand[p]!;
        if ((m & bit) !== 0) {
          const nm = m & clear;
          if (nm === 0) return false;
          cand[p] = nm;
          dirtyUnits |= cellUnitBits[p]!;
          if ((nm & (nm - 1)) === 0) {
            singleQueue[qTail++] = p;
          }
        }
      }
      return true;
    }

    function propagate(depth: number): boolean {
      const base = depth * GRID_SIZE;
      const uBase = depth * unitCount;
      const cand = candStack.subarray(base, base + GRID_SIZE);
      const grid = gridStack.subarray(base, base + GRID_SIZE);
      const used = usedStack.subarray(uBase, uBase + unitCount);

      while (true) {
        // A. Drain Naked Singles queue
        while (qHead < qTail) {
          const c = singleQueue[qHead++]!;
          if (grid[c] !== 0) continue;
          const m = cand[c]!;
          if (m === 0) return false;
          if (!assign(cand, grid, used, c, m)) return false;
        }
        if (emptyCount === 0) return true;

        // B. Scan dirty units for unit dead ends and Hidden Singles (boxes first)
        let progress = false;
        let du = dirtyUnits;
        dirtyUnits = 0;

        while (du !== 0) {
          const uBit = du & -du;
          du ^= uBit;
          const u = 31 - Math.clz32(uBit);
          const uOff = u * 9;
          const c0 = unitsFlat[uOff]!;
          const c1 = unitsFlat[uOff + 1]!;
          const c2 = unitsFlat[uOff + 2]!;
          const c3 = unitsFlat[uOff + 3]!;
          const c4 = unitsFlat[uOff + 4]!;
          const c5 = unitsFlat[uOff + 5]!;
          const c6 = unitsFlat[uOff + 6]!;
          const c7 = unitsFlat[uOff + 7]!;
          const c8 = unitsFlat[uOff + 8]!;
          const m0 = cand[c0]!;
          const m1 = cand[c1]!;
          const m2 = cand[c2]!;
          const m3 = cand[c3]!;
          const m4 = cand[c4]!;
          const m5 = cand[c5]!;
          const m6 = cand[c6]!;
          const m7 = cand[c7]!;
          const m8 = cand[c8]!;

          let once = m0;
          let more = once & m1;
          once |= m1;
          more |= once & m2;
          once |= m2;
          more |= once & m3;
          once |= m3;
          more |= once & m4;
          once |= m4;
          more |= once & m5;
          once |= m5;
          more |= once & m6;
          once |= m6;
          more |= once & m7;
          once |= m7;
          more |= once & m8;
          once |= m8;

          if ((once | used[u]!) !== ALL_CANDIDATES) return false;

          let singles = once & ~more;
          while (singles !== 0) {
            const bit = singles & -singles;
            singles ^= bit;
            let target = -1;
            if ((m0 & bit) !== 0) target = c0;
            else if ((m1 & bit) !== 0) target = c1;
            else if ((m2 & bit) !== 0) target = c2;
            else if ((m3 & bit) !== 0) target = c3;
            else if ((m4 & bit) !== 0) target = c4;
            else if ((m5 & bit) !== 0) target = c5;
            else if ((m6 & bit) !== 0) target = c6;
            else if ((m7 & bit) !== 0) target = c7;
            else if ((m8 & bit) !== 0) target = c8;
            if (target !== -1 && grid[target] === 0) {
              if ((cand[target]! & bit) === 0) return false;
              if (!assign(cand, grid, used, target, bit)) return false;
              progress = true;
            }
          }
          if (qHead < qTail) break;
        }

        if (progress || qHead < qTail) {
          dirtyUnits |= du;
          continue;
        }

        // C. Box -> Row/Col Locked Candidates (Pointing)
        let elimAny = false;
        for (let b = 0; b < 9; b++) {
          const bOff = b * 9;
          const m0 = cand[unitsFlat[bOff]!]!;
          const m1 = cand[unitsFlat[bOff + 1]!]!;
          const m2 = cand[unitsFlat[bOff + 2]!]!;
          const m3 = cand[unitsFlat[bOff + 3]!]!;
          const m4 = cand[unitsFlat[bOff + 4]!]!;
          const m5 = cand[unitsFlat[bOff + 5]!]!;
          const m6 = cand[unitsFlat[bOff + 6]!]!;
          const m7 = cand[unitsFlat[bOff + 7]!]!;
          const m8 = cand[unitsFlat[bOff + 8]!]!;

          const r0 = m0 | m1 | m2;
          const r1 = m3 | m4 | m5;
          const r2 = m6 | m7 | m8;
          const br = ((b / 3) | 0) * 3;
          const bc = (b % 3) * 3;

          for (let mr = 0; mr < 3; mr++) {
            const locked =
              mr === 0
                ? r0 & ~(r1 | r2)
                : mr === 1
                  ? r1 & ~(r0 | r2)
                  : r2 & ~(r0 | r1);
            if (locked === 0) continue;
            const rowBase = (br + mr) * 9;
            const clear = ~locked;
            for (let c = 0; c < 9; c++) {
              if (c >= bc && c < bc + 3) continue;
              const cell = rowBase + c;
              const m = cand[cell]!;
              if ((m & locked) !== 0) {
                const nm = m & clear;
                if (nm === 0) return false;
                cand[cell] = nm;
                dirtyUnits |= cellUnitBits[cell]!;
                if ((nm & (nm - 1)) === 0) singleQueue[qTail++] = cell;
                elimAny = true;
              }
            }
          }

          const c0m = m0 | m3 | m6;
          const c1m = m1 | m4 | m7;
          const c2m = m2 | m5 | m8;
          for (let mc = 0; mc < 3; mc++) {
            const locked =
              mc === 0
                ? c0m & ~(c1m | c2m)
                : mc === 1
                  ? c1m & ~(c0m | c2m)
                  : c2m & ~(c0m | c1m);
            if (locked === 0) continue;
            const col = bc + mc;
            const clear = ~locked;
            for (let r = 0; r < 9; r++) {
              if (r >= br && r < br + 3) continue;
              const cell = r * 9 + col;
              const m = cand[cell]!;
              if ((m & locked) !== 0) {
                const nm = m & clear;
                if (nm === 0) return false;
                cand[cell] = nm;
                dirtyUnits |= cellUnitBits[cell]!;
                if ((nm & (nm - 1)) === 0) singleQueue[qTail++] = cell;
                elimAny = true;
              }
            }
          }
        }

        if (!elimAny) break;
      }

      return true;
    }

    function dfs(depth: number): void {
      if (!propagate(depth)) return;
      if (emptyCount === 0) {
        solutionCount++;
        if (solutionCount === 1) {
          const base = depth * GRID_SIZE;
          firstSolution = new Uint8Array(gridStack.subarray(base, base + GRID_SIZE));
        }
        return;
      }

      const base = depth * GRID_SIZE;
      const uBase = depth * unitCount;
      const cand = candStack.subarray(base, base + GRID_SIZE);

      // MRV: pick empty cell with minimum remaining candidates (stop immediately on bivalue)
      let bestCell = -1;
      let bestCount = 10;
      for (let i = 0; i < GRID_SIZE; i++) {
        const m = cand[i]!;
        if (m === 0) continue;
        const pc = POPCOUNT_512[m]!;
        if (pc < bestCount) {
          bestCount = pc;
          bestCell = i;
          if (pc === 2) break;
        }
      }
      if (bestCell === -1) return;

      const savedEmpty = emptyCount;
      const nextBase = (depth + 1) * GRID_SIZE;
      const nextUBase = (depth + 1) * unitCount;
      const nextCand = candStack.subarray(nextBase, nextBase + GRID_SIZE);
      const nextGrid = gridStack.subarray(nextBase, nextBase + GRID_SIZE);
      const nextUsed = usedStack.subarray(nextUBase, nextUBase + unitCount);

      let mask = cand[bestCell]!;
      while (mask !== 0) {
        const bit = mask & -mask;
        mask ^= bit;

        nextCand.set(cand);
        nextGrid.set(gridStack.subarray(base, base + GRID_SIZE));
        nextUsed.set(usedStack.subarray(uBase, uBase + unitCount));
        emptyCount = savedEmpty;
        qHead = 0;
        qTail = 0;
        dirtyUnits = 0;

        if (assign(nextCand, nextGrid, nextUsed, bestCell, bit)) {
          dfs(depth + 1);
          if (solutionCount >= limit) return;
        }
      }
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
  } finally {
    if (usingShared) {
      sharedWorkspaceInUse = false;
    }
  }
}

export function hasUniqueSolution(
  input: string | Uint8Array,
  variant: SudokuVariant = 'classic',
): boolean {
  return solveBitmask(input, 2, variant).status === 'unique';
}

export function solveSudoku(
  input: string | Uint8Array,
  variant: SudokuVariant = 'classic',
): string | null {
  const res = solveBitmask(input, 2, variant);
  return res.status === 'unique' ? res.solutionString : null;
}

/**
 * Fast first-solution solver (limit = 1).
 * Intended for pre-validated puzzles on the frontend to compute the completed grid immediately.
 */
export function solveFirstSolution(
  input: string | Uint8Array,
  variant: SudokuVariant = 'classic',
): string | null {
  const res = solveBitmask(input, 1, variant);
  return res.solutionString;
}
