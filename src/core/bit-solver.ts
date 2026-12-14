import {
  ALL_CANDIDATES,
  BOX_CELLS,
  BOX_OF,
  COL_CELLS,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  PEERS,
  POPCOUNT_512,
  ROW_CELLS,
  ROW_OF,
  UNITS,
} from './constants.ts';
import type { BitSolveResult } from './types.ts';

// Flat typed lookup tables for hot propagation loops (zero nested array indirection)
const PEERS_FLAT = new Uint8Array(GRID_SIZE * 20);
for (let i = 0; i < GRID_SIZE; i++) {
  const peerList = PEERS[i]!;
  const base = i * 20;
  for (let k = 0; k < 20; k++) {
    PEERS_FLAT[base + k] = peerList[k]!;
  }
}

// 27 units ordered boxes (0..8), rows (9..17), cols (18..26) for box-first locality
const UNITS_FLAT = new Uint8Array(27 * 9);
for (let u = 0; u < 27; u++) {
  const src = u < 9 ? BOX_CELLS[u]! : u < 18 ? ROW_CELLS[u - 9]! : COL_CELLS[u - 18]!;
  const off = u * 9;
  for (let k = 0; k < 9; k++) {
    UNITS_FLAT[off + k] = src[k]!;
  }
}

const CELL_BOX_U = new Uint8Array(GRID_SIZE);
const CELL_ROW_U = new Uint8Array(GRID_SIZE);
const CELL_COL_U = new Uint8Array(GRID_SIZE);
const CELL_UNIT_BITS = new Int32Array(GRID_SIZE);
for (let i = 0; i < GRID_SIZE; i++) {
  const bu = BOX_OF[i]!;
  const ru = 9 + ROW_OF[i]!;
  const cu = 18 + COL_OF[i]!;
  CELL_BOX_U[i] = bu;
  CELL_ROW_U[i] = ru;
  CELL_COL_U[i] = cu;
  CELL_UNIT_BITS[i] = (1 << bu) | (1 << ru) | (1 << cu);
}

const ALL_UNITS_MASK = 0x7ffffff; // 27 bits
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
    usedStack: new Uint16Array(MAX_SEARCH_DEPTH * 27),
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
 * 9-bit bitmask constraint-propagation + MRV backtracking solver:
 * - Propagates Naked Singles, dirty-unit Hidden Singles (with unit dead-end detection),
 *   and Box->Line Locked Candidates before branching on the minimum-candidate cell.
 * - Reuses a guarded preallocated workspace to avoid per-node heap allocations while
 *   remaining safe under re-entrant calls.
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

    // 2. Build unit placed-digit masks & detect initial row/col/box conflicts
    const used0 = usedStack.subarray(0, 27);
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
      if (((used0[bu]! | used0[ru]! | used0[cu]!) & bit) !== 0) {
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
      const mask =
        ALL_CANDIDATES &
        ~(used0[CELL_BOX_U[i]!]! | used0[CELL_ROW_U[i]!]! | used0[CELL_COL_U[i]!]!);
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

    let dirtyUnits = ALL_UNITS_MASK;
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
      if (((used[bu]! | used[ru]! | used[cu]!) & bit) !== 0) return false;
      used[bu]! |= bit;
      used[ru]! |= bit;
      used[cu]! |= bit;
      grid[cell] = LOWEST_DIGIT_512[bit]!;
      cand[cell] = 0;
      emptyCount--;
      dirtyUnits |= CELL_UNIT_BITS[cell]!;

      const pBase = cell * 20;
      const clear = ~bit;
      for (let k = 0; k < 20; k++) {
        const p = PEERS_FLAT[pBase + k]!;
        const m = cand[p]!;
        if ((m & bit) !== 0) {
          const nm = m & clear;
          if (nm === 0) return false;
          cand[p] = nm;
          dirtyUnits |= CELL_UNIT_BITS[p]!;
          if ((nm & (nm - 1)) === 0) {
            singleQueue[qTail++] = p;
          }
        }
      }
      return true;
    }

    function propagate(depth: number): boolean {
      const base = depth * GRID_SIZE;
      const uBase = depth * 27;
      const cand = candStack.subarray(base, base + GRID_SIZE);
      const grid = gridStack.subarray(base, base + GRID_SIZE);
      const used = usedStack.subarray(uBase, uBase + 27);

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
          const c0 = UNITS_FLAT[uOff]!;
          const c1 = UNITS_FLAT[uOff + 1]!;
          const c2 = UNITS_FLAT[uOff + 2]!;
          const c3 = UNITS_FLAT[uOff + 3]!;
          const c4 = UNITS_FLAT[uOff + 4]!;
          const c5 = UNITS_FLAT[uOff + 5]!;
          const c6 = UNITS_FLAT[uOff + 6]!;
          const c7 = UNITS_FLAT[uOff + 7]!;
          const c8 = UNITS_FLAT[uOff + 8]!;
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
          const m0 = cand[UNITS_FLAT[bOff]!]!;
          const m1 = cand[UNITS_FLAT[bOff + 1]!]!;
          const m2 = cand[UNITS_FLAT[bOff + 2]!]!;
          const m3 = cand[UNITS_FLAT[bOff + 3]!]!;
          const m4 = cand[UNITS_FLAT[bOff + 4]!]!;
          const m5 = cand[UNITS_FLAT[bOff + 5]!]!;
          const m6 = cand[UNITS_FLAT[bOff + 6]!]!;
          const m7 = cand[UNITS_FLAT[bOff + 7]!]!;
          const m8 = cand[UNITS_FLAT[bOff + 8]!]!;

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
                dirtyUnits |= CELL_UNIT_BITS[cell]!;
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
                dirtyUnits |= CELL_UNIT_BITS[cell]!;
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
      const uBase = depth * 27;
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
      const nextUBase = (depth + 1) * 27;
      const nextCand = candStack.subarray(nextBase, nextBase + GRID_SIZE);
      const nextGrid = gridStack.subarray(nextBase, nextBase + GRID_SIZE);
      const nextUsed = usedStack.subarray(nextUBase, nextUBase + 27);

      let mask = cand[bestCell]!;
      while (mask !== 0) {
        const bit = mask & -mask;
        mask ^= bit;

        nextCand.set(cand);
        nextGrid.set(gridStack.subarray(base, base + GRID_SIZE));
        nextUsed.set(usedStack.subarray(uBase, uBase + 27));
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
