import {
  ALL_CANDIDATES,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  POPCOUNT_512,
  cellLabel,
} from './constants.ts';
import { parsePuzzle, solveFirstSolution } from './bit-solver.ts';
import { findBoardConflicts, humanSolve } from './human-solver.ts';
import type {
  ChainContradiction,
  ChainInferenceStep,
  ChainLinkReason,
  ContradictionChain,
  ContradictionChainOptions,
  Digit,
  DrillEndgame,
  DrillLevel,
  SudokuVariant,
  UnitType,
} from './types.ts';
import { getTopology, type VariantTopology } from './variants.ts';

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
  return new Uint8Array(input);
}

/**
 * Computes pure legal 9-bit candidate masks from placed digits on `grid`.
 */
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

/**
 * Returns sorted cell indices of all empty cells with exactly 2 candidates.
 */
export function collectBivalueCells(grid: Uint8Array, candidates: Uint16Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0 && POPCOUNT_512[candidates[i]!] === 2) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Returns all empty cells currently solvable immediately via L1 Naked Single or L2 Hidden Single.
 */
export function collectDirectSingleCells(
  grid: Uint8Array,
  candidates: Uint16Array,
  variant: SudokuVariant = 'classic',
): Set<number> {
  const topo = getTopology(variant);
  const singles = new Set<number>();

  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0 && POPCOUNT_512[candidates[i]!] === 1) {
      singles.add(i);
    }
  }

  for (let u = 0; u < topo.unitCount; u++) {
    const cells = topo.units[u]!;
    let once = 0;
    let more = 0;
    for (let k = 0; k < 9; k++) {
      const m = candidates[cells[k]!]!;
      more |= once & m;
      once |= m;
    }
    let uniqueMask = once & ~more;
    while (uniqueMask !== 0) {
      const bit = uniqueMask & -uniqueMask;
      uniqueMask ^= bit;
      for (let k = 0; k < 9; k++) {
        const c = cells[k]!;
        if (grid[c] === 0 && (candidates[c]! & bit) !== 0) {
          singles.add(c);
          break;
        }
      }
    }
  }

  return singles;
}

function hasAnyContradiction(
  grid: Uint8Array,
  cand: Uint16Array,
  topo: VariantTopology,
): boolean {
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0 && cand[i] === 0) return true;
  }
  for (let u = 0; u < topo.unitCount; u++) {
    const cells = topo.units[u]!;
    let placed = 0;
    let cm = 0;
    for (let k = 0; k < 9; k++) {
      const c = cells[k]!;
      const v = grid[c]!;
      if (v !== 0) placed |= DIGIT_BIT[v]!;
      else cm |= cand[c]!;
    }
    if ((placed | cm) !== ALL_CANDIDATES) return true;
  }
  return false;
}

interface RawStep {
  readonly cell: number;
  readonly digit: Digit;
  readonly reason: ChainLinkReason;
  readonly unitType?: UnitType;
  readonly unitIndex?: number;
  readonly rawDeps: readonly number[];
}

interface RawContradiction {
  readonly contradiction: ChainContradiction;
  readonly rawDeps: readonly number[];
}

function unitReason(unitType: UnitType): ChainLinkReason {
  if (unitType === 'box') return 'hidden-box';
  if (unitType === 'row') return 'hidden-row';
  if (unitType === 'diag') return 'hidden-diag';
  return 'hidden-col';
}

function formatUnitShort(type: UnitType, index: number): string {
  const n = index + 1;
  if (type === 'row') return `Row ${n}`;
  if (type === 'col') return `Col ${n}`;
  if (type === 'diag') return index === 0 ? 'Main Diagonal' : 'Anti-Diagonal';
  return `Box ${n}`;
}

function buildChainExplanation(
  startCell: number,
  assumedDigit: Digit,
  provenDigit: Digit,
  steps: readonly ChainInferenceStep[],
  contradiction: ChainContradiction,
): string {
  const path = steps
    .slice(1)
    .map((s) => `${cellLabel(s.cell)}=${s.digit}`)
    .join(' -> ');
  const contraText =
    contradiction.kind === 'empty-cell' && contradiction.cell !== undefined
      ? `${cellLabel(contradiction.cell)} has 0 candidates`
      : contradiction.unitType &&
          contradiction.unitIndex !== undefined &&
          contradiction.digit !== undefined
        ? `${formatUnitShort(contradiction.unitType, contradiction.unitIndex)} has no slot for ${contradiction.digit}`
        : 'contradiction';
  return `Assume ${cellLabel(startCell)}=${assumedDigit}${path ? ` -> ${path}` : ''} -> ${contraText}; therefore ${cellLabel(startCell)}=${provenDigit}`;
}

function probeAssumption(
  origGrid: Uint8Array,
  origCand: Uint16Array,
  topo: VariantTopology,
  startCell: number,
  startCandidates: readonly [Digit, Digit],
  assumedDigit: Digit,
  provenDigit: Digit,
  maxDepth: number,
  minDepth: number,
): ContradictionChain | null {
  const grid = new Uint8Array(origGrid);
  const cand = new Uint16Array(origCand);
  const placedBy = new Int16Array(GRID_SIZE).fill(-1);
  const eliminatorOf = new Int16Array(GRID_SIZE * 10).fill(-1);
  const rawSteps: RawStep[] = [];

  // Allow extra raw exploration steps before backward causal pruning so unrelated singles
  // don't hide a short 2..5-step causal chain.
  const rawLimit = Math.min(24, Math.max(maxDepth * 3 + 2, 12));

  function applyPlacement(cell: number, digit: Digit, stepIdx: number): void {
    grid[cell] = digit;
    cand[cell] = 0;
    placedBy[cell] = stepIdx;
    const bit = DIGIT_BIT[digit]!;
    const clearBit = ~bit;
    const peers = topo.peers[cell]!;
    for (let k = 0; k < peers.length; k++) {
      const p = peers[k]!;
      if ((cand[p]! & bit) !== 0) {
        cand[p]! &= clearBit;
        const key = p * 10 + digit;
        if (eliminatorOf[key] === -1) {
          eliminatorOf[key] = stepIdx;
        }
      }
    }
  }

  function detectContradiction(): RawContradiction | null {
    // 1. Prefer empty-cell contradiction (most intuitive to verify mentally)
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid[i] === 0 && cand[i] === 0) {
        const deps = new Set<number>();
        let m = origCand[i]!;
        while (m !== 0) {
          const bit = m & -m;
          m ^= bit;
          const d = LOWEST_DIGIT_512[bit]!;
          const elim = eliminatorOf[i * 10 + d]!;
          if (elim >= 0) deps.add(elim);
        }
        return {
          contradiction: {
            kind: 'empty-cell',
            cell: i,
            cells: [i],
          },
          rawDeps: Array.from(deps),
        };
      }
    }

    // 2. Unit-level missing-digit contradiction (prefer box -> row -> col -> diag)
    for (let pass = 0; pass < topo.boxFirstOrder.length; pass++) {
      const u = topo.boxFirstOrder[pass]!;
      const cells = topo.units[u]!;
      let placedMask = 0;
      let candMask = 0;
      for (let k = 0; k < 9; k++) {
        const c = cells[k]!;
        const v = grid[c]!;
        if (v !== 0) placedMask |= DIGIT_BIT[v]!;
        else candMask |= cand[c]!;
      }
      const missingMask = ALL_CANDIDATES & ~(placedMask | candMask);
      if (missingMask !== 0) {
        const bit = missingMask & -missingMask;
        const digit = LOWEST_DIGIT_512[bit] as Digit;
        const meta = topo.unitMeta[u]!;
        const deps = new Set<number>();
        const involvedCells: number[] = [];
        for (let k = 0; k < 9; k++) {
          const c = cells[k]!;
          if ((origCand[c]! & bit) !== 0) {
            involvedCells.push(c);
            const el = eliminatorOf[c * 10 + digit]!;
            const pb = placedBy[c]!;
            if (el >= 0) deps.add(el);
            else if (pb >= 0) deps.add(pb);
          }
        }
        return {
          contradiction: {
            kind: 'unit-missing-digit',
            unitType: meta.type,
            unitIndex: meta.index,
            digit,
            cells: involvedCells,
          },
          rawDeps: Array.from(deps),
        };
      }
    }

    return null;
  }

  function findNextForcedStep(): RawStep | null {
    const lastCell = rawSteps[rawSteps.length - 1]!.cell;

    // 1a. Naked Single that is a peer of the most recent step (domino locality!)
    let fallbackNsCell = -1;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid[i] !== 0) continue;
      const m = cand[i]!;
      if (POPCOUNT_512[m] !== 1) continue;
      if (topo.isPeer[lastCell * GRID_SIZE + i] === 1) {
        fallbackNsCell = i;
        break;
      }
      if (fallbackNsCell === -1) {
        fallbackNsCell = i;
      }
    }

    if (fallbackNsCell !== -1) {
      const digit = LOWEST_DIGIT_512[cand[fallbackNsCell]!] as Digit;
      const deps = new Set<number>();
      let rem = origCand[fallbackNsCell]! & ~DIGIT_BIT[digit]!;
      while (rem !== 0) {
        const bit = rem & -rem;
        rem ^= bit;
        const d = LOWEST_DIGIT_512[bit]!;
        const el = eliminatorOf[fallbackNsCell * 10 + d]!;
        if (el >= 0) deps.add(el);
      }
      return {
        cell: fallbackNsCell,
        digit,
        reason: 'naked-single',
        rawDeps: Array.from(deps),
      };
    }

    // 2. Hidden Single: scan boxes first, then rows, cols, optional diagonals
    for (let pass = 0; pass < topo.boxFirstOrder.length; pass++) {
      const u = topo.boxFirstOrder[pass]!;
      const cells = topo.units[u]!;
      let once = 0;
      let more = 0;
      for (let k = 0; k < 9; k++) {
        const m = cand[cells[k]!]!;
        more |= once & m;
        once |= m;
      }
      const singles = once & ~more;
      if (singles === 0) continue;

      const bit = singles & -singles;
      const digit = LOWEST_DIGIT_512[bit] as Digit;
      let targetCell = -1;
      for (let k = 0; k < 9; k++) {
        const c = cells[k]!;
        if ((cand[c]! & bit) !== 0) {
          targetCell = c;
          break;
        }
      }
      if (targetCell === -1) continue;

      const meta = topo.unitMeta[u]!;
      const deps = new Set<number>();
      for (let k = 0; k < 9; k++) {
        const c = cells[k]!;
        if (c === targetCell) continue;
        if ((origCand[c]! & bit) !== 0) {
          const el = eliminatorOf[c * 10 + digit]!;
          const pb = placedBy[c]!;
          if (el >= 0) deps.add(el);
          else if (pb >= 0) deps.add(pb);
        }
      }
      return {
        cell: targetCell,
        digit,
        reason: unitReason(meta.type),
        unitType: meta.type,
        unitIndex: meta.index,
        rawDeps: Array.from(deps),
      };
    }

    return null;
  }

  // Step 0: assumption
  rawSteps.push({
    cell: startCell,
    digit: assumedDigit,
    reason: 'assume',
    rawDeps: [],
  });
  applyPlacement(startCell, assumedDigit, 0);

  let foundContra = detectContradiction();

  for (let iter = 0; iter < rawLimit && !foundContra; iter++) {
    const next = findNextForcedStep();
    if (!next) break;
    const stepIdx = rawSteps.length;
    rawSteps.push(next);
    applyPlacement(next.cell, next.digit, stepIdx);
    foundContra = detectContradiction();
  }

  if (!foundContra) return null;

  // Backward causal pruning from contradiction dependencies back to step 0
  const needed = new Set<number>();
  const queue: number[] = [];
  for (const dep of foundContra.rawDeps) {
    if (!needed.has(dep)) {
      needed.add(dep);
      queue.push(dep);
    }
  }
  while (queue.length > 0) {
    const idx = queue.pop()!;
    const st = rawSteps[idx];
    if (!st) continue;
    for (const dep of st.rawDeps) {
      if (!needed.has(dep)) {
        needed.add(dep);
        queue.push(dep);
      }
    }
  }
  needed.add(0);

  const keptRawIndices = Array.from(needed).sort((a, b) => a - b);
  const depth = keptRawIndices.length - 1;
  if (depth < minDepth || depth > maxDepth) {
    return null;
  }

  const indexMap = new Map<number, number>();
  keptRawIndices.forEach((rawIdx, newIdx) => indexMap.set(rawIdx, newIdx));

  const prunedSteps: ChainInferenceStep[] = keptRawIndices.map((rawIdx) => {
    const st = rawSteps[rawIdx]!;
    const causedBy = st.rawDeps
      .map((d) => indexMap.get(d))
      .filter((v): v is number => v !== undefined)
      .sort((a, b) => a - b);
    return {
      cell: st.cell,
      digit: st.digit,
      reason: st.reason,
      ...(st.unitType !== undefined ? { unitType: st.unitType } : {}),
      ...(st.unitIndex !== undefined ? { unitIndex: st.unitIndex } : {}),
      causedBy,
    };
  });

  return {
    startCell,
    startCandidates,
    assumedDigit,
    provenDigit,
    steps: prunedSteps,
    depth,
    contradiction: foundContra.contradiction,
    explanation: buildChainExplanation(
      startCell,
      assumedDigit,
      provenDigit,
      prunedSteps,
      foundContra.contradiction,
    ),
  };
}

/**
 * Lower score is better (more intuitive for mental simulation).
 */
function scoreChain(chain: ContradictionChain, topo: VariantTopology): number {
  let score = chain.depth * 100;

  // Slightly prefer 2..4 step chains over 1-step trivialities or 5-step deep chains
  if (chain.depth === 1) score += 15;

  for (let i = 1; i < chain.steps.length; i++) {
    const s = chain.steps[i]!;
    if (s.reason === 'hidden-box') score += 12;
    else if (
      s.reason === 'hidden-row' ||
      s.reason === 'hidden-col' ||
      s.reason === 'hidden-diag'
    ) {
      score += 26;
    }

    // Reward spatial locality between consecutive steps
    const prev = chain.steps[i - 1]!;
    if (topo.isPeer[prev.cell * GRID_SIZE + s.cell] === 1) {
      score -= 8;
    }
  }

  if (chain.contradiction.kind === 'empty-cell') {
    score -= 10;
  } else if (chain.contradiction.unitType === 'box') {
    score -= 4;
  }

  return score;
}

/**
 * Searches all bivalue cells on the board for the shortest, most human-readable
 * forced contradiction chain (depth in [minDepth, maxDepth]).
 */
export function findContradictionChain(
  input: string | Uint8Array,
  options: ContradictionChainOptions = {},
): ContradictionChain | null {
  const variant = options.variant ?? 'classic';
  const topo = getTopology(variant);
  const maxDepth = options.maxDepth ?? 5;
  const minDepth = options.minDepth ?? 1;
  const grid = parseInputGrid(input);

  if (findBoardConflicts(grid, variant).length > 0) return null;

  const legal = computePureLegalCandidates(grid, variant);
  const cand = new Uint16Array(GRID_SIZE);
  if (options.initialCandidates) {
    for (let i = 0; i < GRID_SIZE; i++) {
      cand[i] = grid[i] === 0 ? legal[i]! & (options.initialCandidates[i]! & ALL_CANDIDATES) : 0;
    }
  } else {
    cand.set(legal);
  }

  if (hasAnyContradiction(grid, cand, topo)) return null;

  const candidatesToTry =
    options.startCell !== undefined
      ? [options.startCell]
      : collectBivalueCells(grid, cand);

  let best: ContradictionChain | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cell of candidatesToTry) {
    if (cell < 0 || cell >= GRID_SIZE || grid[cell] !== 0) continue;
    const mask = cand[cell]!;
    if (POPCOUNT_512[mask] !== 2) continue;

    const b1 = mask & -mask;
    const b2 = mask ^ b1;
    const d1 = LOWEST_DIGIT_512[b1] as Digit;
    const d2 = LOWEST_DIGIT_512[b2] as Digit;
    const pair: readonly [Digit, Digit] = [d1, d2];

    const c1 = probeAssumption(grid, cand, topo, cell, pair, d1, d2, maxDepth, minDepth);
    if (c1) {
      const s = scoreChain(c1, topo);
      if (s < bestScore) {
        best = c1;
        bestScore = s;
      }
    }

    const c2 = probeAssumption(grid, cand, topo, cell, pair, d2, d1, maxDepth, minDepth);
    if (c2) {
      const s = scoreChain(c2, topo);
      if (s < bestScore) {
        best = c2;
        bestScore = s;
      }
    }
  }

  return best;
}

/**
 * Finds a contradiction chain that specifically starts at `cell` (useful for post-move replay).
 */
export function findContradictionChainForCell(
  input: string | Uint8Array,
  cell: number,
  options: Omit<ContradictionChainOptions, 'startCell'> = {},
): ContradictionChain | null {
  return findContradictionChain(input, { ...options, startCell: cell });
}

interface StallConfig {
  readonly maxPreSolveLevel: number;
  readonly minDepth: number;
  readonly maxDepth: number;
}

const DRILL_LEVEL_CONFIG: Readonly<Record<DrillLevel, StallConfig>> = {
  short: { maxPreSolveLevel: 7, minDepth: 2, maxDepth: 3 },
  medium: { maxPreSolveLevel: 7, minDepth: 4, maxDepth: 5 },
  clue17: { maxPreSolveLevel: 7, minDepth: 2, maxDepth: 5 },
};

/**
 * Advances a puzzle via `humanSolve` up to the stall point before L8 (X-Wing / XY-Wing / Swordfish)
 * and extracts a clean bivalue contradiction drill endgame.
 * Returns null if the puzzle does not produce a qualifying contradiction chain in the target depth band.
 */
export function extractDrillEndgame(
  puzzleStr: string,
  level: DrillLevel,
  precomputedSolution?: Uint8Array,
): DrillEndgame | null {
  const cfg = DRILL_LEVEL_CONFIG[level];
  const grid = parseInputGrid(puzzleStr);
  let cand: Uint16Array | undefined;

  while (true) {
    const res = humanSolve(grid, {
      recordSteps: true,
      stopOnFirstStep: true,
      initialCandidates: cand,
    });
    if (res.solved || res.hasContradiction || res.steps.length === 0) {
      return null;
    }
    const step = res.steps[0]!;
    if (step.technique === 'GUESS' || step.level > cfg.maxPreSolveLevel) {
      break;
    }
    grid.set(res.finalGrid);
    cand = res.finalCandidates;
  }

  // Always use pure legal candidates derived directly from visible grid placements,
  // so the player never relies on invisible prior Pair/Triple eliminations.
  const pureCand = computePureLegalCandidates(grid);
  const directSingleCells = collectDirectSingleCells(grid, pureCand);
  if (directSingleCells.size > 0) {
    return null;
  }

  let emptyCount = 0;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] === 0) emptyCount++;
  }
  if (emptyCount < 6) return null;

  const bivalueCells = collectBivalueCells(grid, pureCand);
  if (bivalueCells.length < 2) return null;

  const chain = findContradictionChain(grid, {
    initialCandidates: pureCand,
    minDepth: cfg.minDepth,
    maxDepth: cfg.maxDepth,
  });
  if (!chain) return null;

  let solution = precomputedSolution;
  if (!solution) {
    // Solve from the already-advanced stall grid (~25 empties) for sub-millisecond speed
    const solStr = solveFirstSolution(grid);
    if (!solStr) return null;
    solution = parseInputGrid(solStr);
  }

  // Sanity guard: proven digit must match unique solution
  if (solution[chain.startCell] !== chain.provenDigit) {
    return null;
  }

  return {
    sourcePuzzle: puzzleStr,
    grid,
    solution,
    candidates: pureCand,
    bivalueCells,
    chain,
    emptyCount,
    directSingleCells,
  };
}
