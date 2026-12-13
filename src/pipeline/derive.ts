import {
  countClues,
  createRng,
  gridToString,
  humanSolve,
  parsePuzzle,
  transformPuzzle,
} from '../core/index.ts';
import type {
  DifficultyTier,
  HumanSolveResult,
  SolveFlag,
  TechniqueCode,
} from '../core/types.ts';
import type { SelectedPuzzleRecord, Stage2Record } from './types.ts';

export type Clue17Bucket = 'L6_L10' | 'L5' | 'L4' | 'L3' | 'G';
export type MediumTargetTech = 'LOCKED' | 'NP' | 'HP';
export type EasyDeriveMode = 'any' | 'hs_only';

export interface DeriveOptions {
  readonly clue17Bucket?: Clue17Bucket;
  readonly mediumTargetTech?: MediumTargetTech;
  readonly easyMode?: EasyDeriveMode;
}

/**
 * Counts cells at the exact same coordinate (0..80) having the exact same non-zero clue.
 */
export function exactClueOverlap(a: string, b: string): number {
  let overlap = 0;
  for (let i = 0; i < 81; i++) {
    const ca = a.charCodeAt(i);
    if (ca !== 48 && ca === b.charCodeAt(i)) {
      overlap++;
    }
  }
  return overlap;
}

/**
 * Sliding-window near-duplicate filter over source_id-ordered records.
 * Within ±windowSize lines (|source_id_a - source_id_b| <= windowSize),
 * if two puzzles share >= overlapThreshold identical (cell, digit) clues, keep only the first.
 */
export function dedupeSlidingWindow<
  T extends { readonly source_id: number; readonly puzzle: string },
>(
  records: readonly T[],
  windowSize = 50,
  overlapThreshold = 14,
): { readonly kept: T[]; readonly removedCount: number } {
  const kept: T[] = [];
  const window: T[] = [];
  let windowStart = 0;
  let removedCount = 0;

  for (let i = 0; i < records.length; i++) {
    const curr = records[i]!;
    const minSourceId = curr.source_id - windowSize;
    while (windowStart < window.length && window[windowStart]!.source_id < minSourceId) {
      windowStart++;
    }
    if (windowStart > 256) {
      window.splice(0, windowStart);
      windowStart = 0;
    }

    let isDup = false;
    for (let j = windowStart; j < window.length; j++) {
      if (exactClueOverlap(curr.puzzle, window[j]!.puzzle) >= overlapThreshold) {
        isDup = true;
        break;
      }
    }

    if (isDup) {
      removedCount++;
    } else {
      kept.push(curr);
      window.push(curr);
    }
  }

  return { kept, removedCount };
}

/**
 * Mixes baseSeed, sourceId, and salt into a deterministic 32-bit seed.
 */
export function deriveSeed(baseSeed: number, sourceId: number, salt: number): number {
  let h = (baseSeed ^ 0x811c9dc5) >>> 0;
  h = Math.imul(h ^ (sourceId >>> 0), 0x01000193) >>> 0;
  h = Math.imul(h ^ (salt >>> 0), 0x01000193) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

function applySafeTransform(
  puzzle: string,
  predicate: (res: HumanSolveResult) => boolean,
  baseSeed: number,
  sourceId: number,
): { readonly puzzle: string; readonly res: HumanSolveResult } {
  for (let attempt = 0; attempt < 3; attempt++) {
    const tfSeed = deriveSeed(baseSeed, sourceId, 1000 + attempt);
    const transformed = transformPuzzle(puzzle, tfSeed);
    const res = humanSolve(transformed, { recordSteps: false });
    if (predicate(res)) {
      return { puzzle: transformed, res };
    }
  }
  return {
    puzzle,
    res: humanSolve(puzzle, { recordSteps: false }),
  };
}

function collectBottleneckCells(
  grid: Uint8Array,
  res: HumanSolveResult,
  maxAllowedLevel: number,
): number[] {
  if (res.requiresGuess) {
    return [...res.bottleneckCells];
  }
  const detailed = humanSolve(grid, { recordSteps: true });
  const cells = new Set<number>();
  for (const step of detailed.steps) {
    if (step.level > maxAllowedLevel) {
      for (const c of step.focusCells) {
        if (grid[c] === 0) cells.add(c);
      }
      for (const e of step.eliminations) {
        if (grid[e.cell] === 0) cells.add(e.cell);
      }
      break;
    }
  }
  if (cells.size === 0) {
    for (let i = 0; i < 81; i++) {
      if (grid[i] === 0) cells.add(i);
    }
  }
  return Array.from(cells);
}

/**
 * Collects cells placed strictly BEFORE the first step at or above `thresholdLevel`
 * (or matching `stopTech`). Revealing a subset of these preserves the downstream bottleneck.
 */
function collectEarlySafePlacements(
  grid: Uint8Array,
  thresholdLevel: number,
  stopTech?: TechniqueCode,
): number[] {
  const detailed = humanSolve(grid, { recordSteps: true });
  const safe: number[] = [];
  for (const step of detailed.steps) {
    if (stopTech !== undefined && step.technique === stopTech) break;
    if (step.level >= thresholdLevel) break;
    for (const p of step.placements) {
      if (grid[p.cell] === 0) {
        safe.push(p.cell);
      }
    }
  }
  return safe;
}

/**
 * Derives an Easy puzzle (32-38 clues, L1-L2, flag L):
 * - Pre-fill target uniformly drawn from [32, 36] via deterministic RNG
 * - Bottleneck-breaking up to 38 clues
 * - Supports `hs_only` mode to ensure NS <= 50% (rest HS_BOX / HS_LINE)
 */
export function deriveEasy(
  record: Stage2Record,
  baseSeed: number,
  mode: EasyDeriveMode = 'any',
): SelectedPuzzleRecord | null {
  const sol = parsePuzzle(record.solution);
  const rawGrid = parsePuzzle(record.puzzle);
  if (!sol || !rawGrid) return null;

  const emptyCells: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (rawGrid[i] === 0) emptyCells.push(i);
  }

  const accepts = (res: HumanSolveResult): boolean => {
    if (res.flag !== 'L') return false;
    if (mode === 'hs_only') {
      return res.maxTech === 'HS_BOX' || res.maxTech === 'HS_LINE';
    }
    return res.maxLevel >= 1 && res.maxLevel <= 2;
  };

  const maxAttempts = mode === 'hs_only' ? 3 : 2;
  let earlyNsCells: number[] | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const rng = createRng(
      deriveSeed(baseSeed, record.source_id, (mode === 'hs_only' ? 120 : 10) + attempt),
    );
    const grid = new Uint8Array(rawGrid);
    const prefillTarget = 32 + rng.nextInt(5); // uniform in [32, 36]

    let prefillOrder: number[];
    if (mode === 'hs_only' && attempt === 2) {
      // Preserve Hidden Single bottleneck by preferring early NS placements first
      if (earlyNsCells === null) {
        earlyNsCells = collectEarlySafePlacements(rawGrid, 2);
      }
      const safeSet = new Set(earlyNsCells);
      const rest = emptyCells.filter((c) => !safeSet.has(c));
      prefillOrder = [...rng.shuffle([...earlyNsCells]), ...rng.shuffle(rest)];
    } else {
      prefillOrder = rng.shuffle([...emptyCells]);
    }

    let clues = record.clues;
    let idx = 0;
    while (clues < prefillTarget && idx < prefillOrder.length) {
      const c = prefillOrder[idx++]!;
      grid[c] = sol[c]!;
      clues++;
    }

    while (clues <= 38) {
      const res = humanSolve(grid, { recordSteps: false });
      if (accepts(res)) {
        const final = applySafeTransform(
          gridToString(grid),
          accepts,
          baseSeed,
          record.source_id,
        );
        if (accepts(final.res)) {
          return {
            tier: 'easy',
            source_id: record.source_id,
            puzzle: final.puzzle,
            maxTech: final.res.maxTech,
            maxLevel: final.res.maxLevel,
            flag: final.res.flag,
            score: final.res.score,
            clues,
            addedClues: clues - record.clues,
            rawMaxTech: record.maxTech,
            rawMaxLevel: record.maxLevel,
          };
        }
      }
      // If hs_only already collapsed to NS (L1), adding more clues won't restore L2
      if (mode === 'hs_only' && res.maxLevel < 2) break;
      if (clues === 38) break;

      const candidates = rng.shuffle(collectBottleneckCells(grid, res, 2));
      let bestCell = -1;
      let bestLevel = 999;
      let bestStuck = 999;
      const limit = Math.min(candidates.length, 4);

      for (let k = 0; k < limit; k++) {
        const c = candidates[k]!;
        if (grid[c] !== 0) continue;
        grid[c] = sol[c]!;
        const trial = humanSolve(grid, { recordSteps: false });
        grid[c] = 0;

        if (accepts(trial)) {
          bestCell = c;
          break;
        }
        if (mode === 'hs_only' && trial.maxLevel < 2) continue;
        if (
          trial.maxLevel < bestLevel ||
          (trial.maxLevel === bestLevel && trial.stuckCellCount < bestStuck)
        ) {
          bestLevel = trial.maxLevel;
          bestStuck = trial.stuckCellCount;
          bestCell = c;
        }
      }

      if (bestCell === -1) break;
      grid[bestCell] = sol[bestCell]!;
      clues++;
    }
  }

  return null;
}

/**
 * Derives a Medium puzzle (24-30 clues, L3-L5, flag L).
 * When `targetTech` is specified ('LOCKED' | 'NP' | 'HP'), targets that exact sub-technique.
 */
export function deriveMedium(
  record: Stage2Record,
  baseSeed: number,
  targetTech?: MediumTargetTech,
): SelectedPuzzleRecord | null {
  const sol = parsePuzzle(record.solution);
  const rawGrid = parsePuzzle(record.puzzle);
  if (!sol || !rawGrid) return null;

  const minLevel =
    targetTech === 'HP' ? 5 : targetTech === 'NP' ? 4 : 3;
  const maxLevel =
    targetTech === 'LOCKED' ? 3 : targetTech === 'NP' ? 4 : 5;

  const accepts = (res: HumanSolveResult): boolean => {
    if (res.flag !== 'L') return false;
    if (targetTech !== undefined) return res.maxTech === targetTech;
    return res.maxLevel >= 3 && res.maxLevel <= 5;
  };

  const emptyCells: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (rawGrid[i] === 0) emptyCells.push(i);
  }

  let earlySafeCells: number[] | null = null;
  const saltBase =
    targetTech === 'HP' ? 350 : targetTech === 'NP' ? 330 : targetTech === 'LOCKED' ? 310 : 30;

  for (let attempt = 0; attempt < 3; attempt++) {
    const rng = createRng(deriveSeed(baseSeed, record.source_id, saltBase + attempt));
    const grid = new Uint8Array(rawGrid);

    let prefillOrder: number[];
    let prefillTarget = 24;
    if (attempt < 1) {
      prefillOrder = rng.shuffle([...emptyCells]);
    } else {
      // Bottleneck-preserving pre-fill: prefer cells placed BEFORE target bottleneck level
      if (earlySafeCells === null) {
        earlySafeCells = collectEarlySafePlacements(rawGrid, minLevel, targetTech);
      }
      const safeSet = new Set(earlySafeCells);
      const rest = emptyCells.filter((c) => !safeSet.has(c));
      prefillOrder = [...rng.shuffle([...earlySafeCells]), ...rng.shuffle(rest)];
      // Slight natural spread across 24..26 when enough early safe placements exist
      if (attempt === 1 && earlySafeCells.length >= 10) {
        prefillTarget = 24 + rng.nextInt(3);
      }
    }

    let clues = record.clues;
    let idx = 0;
    while (clues < prefillTarget && idx < prefillOrder.length) {
      const c = prefillOrder[idx++]!;
      grid[c] = sol[c]!;
      clues++;
    }

    while (clues <= 30) {
      const res = humanSolve(grid, { recordSteps: false });
      if (accepts(res)) {
        const final = applySafeTransform(
          gridToString(grid),
          accepts,
          baseSeed,
          record.source_id,
        );
        if (accepts(final.res)) {
          return {
            tier: 'medium',
            source_id: record.source_id,
            puzzle: final.puzzle,
            maxTech: final.res.maxTech,
            maxLevel: final.res.maxLevel,
            flag: final.res.flag,
            score: final.res.score,
            clues,
            addedClues: clues - record.clues,
            rawMaxTech: record.maxTech,
            rawMaxLevel: record.maxLevel,
          };
        }
      }
      if (res.maxLevel < minLevel || clues === 30) {
        break;
      }

      const candidates = rng.shuffle(collectBottleneckCells(grid, res, maxLevel));
      let bestCell = -1;
      let bestLevel = 999;
      let bestStuck = 999;
      const limit = Math.min(candidates.length, 6);

      for (let k = 0; k < limit; k++) {
        const c = candidates[k]!;
        if (grid[c] !== 0) continue;
        grid[c] = sol[c]!;
        const trial = humanSolve(grid, { recordSteps: false });
        grid[c] = 0;

        if (accepts(trial)) {
          bestCell = c;
          break;
        }
        if (trial.maxLevel >= minLevel) {
          if (
            trial.maxLevel < bestLevel ||
            (trial.maxLevel === bestLevel && trial.stuckCellCount < bestStuck)
          ) {
            bestLevel = trial.maxLevel;
            bestStuck = trial.stuckCellCount;
            bestCell = c;
          }
        }
      }

      if (bestCell === -1) break;
      grid[bestCell] = sol[bestCell]!;
      clues++;
    }
  }

  return null;
}

/**
 * Derives a Hard puzzle strictly in 19-23 clues (2-6 added clues), L6-L10, flag L:
 * - From remaining raw L6-L10 puzzles: adds 2-6 bottleneck-preserving clues to reach 19-23 clues.
 * - From raw L99 (G) puzzles: performs targeted bottleneck-breaking (2-6 clues); if 1 clue hits
 *   L6-L10 at 18 clues, adds 1 bottleneck-preserving clue to reach 19 clues.
 */
export function deriveHard(
  record: Stage2Record,
  baseSeed: number,
): SelectedPuzzleRecord | null {
  const sol = parsePuzzle(record.solution);
  const rawGrid = parsePuzzle(record.puzzle);
  if (!sol || !rawGrid) return null;

  const isHardLogical = (res: HumanSolveResult): boolean =>
    res.flag === 'L' && res.maxLevel >= 6 && res.maxLevel <= 10;

  // Path A: Remaining raw L6-L10 puzzle -> add 2..6 bottleneck-preserving clues to reach 19..23
  if (record.flag === 'L' && record.maxLevel >= 6 && record.maxLevel <= 10) {
    const earlySafe = collectEarlySafePlacements(rawGrid, 6);
    if (earlySafe.length < 2) return null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const rng = createRng(deriveSeed(baseSeed, record.source_id, 500 + attempt));
      const shuffledSafe = rng.shuffle([...earlySafe]);
      const maxAdd = Math.min(6, shuffledSafe.length);
      const targetAdd = attempt === 0 ? 2 + rng.nextInt(Math.min(3, maxAdd - 1)) : 2;
      const grid = new Uint8Array(rawGrid);
      for (let i = 0; i < targetAdd; i++) {
        const c = shuffledSafe[i]!;
        grid[c] = sol[c]!;
      }
      const clues = record.clues + targetAdd;
      if (clues < 19 || clues > 23) continue;

      const res = humanSolve(grid, { recordSteps: false });
      if (isHardLogical(res)) {
        const final = applySafeTransform(
          gridToString(grid),
          isHardLogical,
          baseSeed,
          record.source_id,
        );
        if (isHardLogical(final.res)) {
          return {
            tier: 'hard',
            source_id: record.source_id,
            puzzle: final.puzzle,
            maxTech: final.res.maxTech,
            maxLevel: final.res.maxLevel,
            flag: final.res.flag,
            score: final.res.score,
            clues,
            addedClues: targetAdd,
            rawMaxTech: record.maxTech,
            rawMaxLevel: record.maxLevel,
          };
        }
      }
    }
    return null;
  }

  // Path B: Raw L99 (G) puzzle -> targeted 2..6 clue bottleneck-breaking
  if (record.flag !== 'G') return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const rng = createRng(deriveSeed(baseSeed, record.source_id, 50 + attempt));
    const grid = new Uint8Array(rawGrid);
    let clues = record.clues;

    for (let added = 1; added <= 6; added++) {
      const cur = humanSolve(grid, { recordSteps: false });
      if (!cur.requiresGuess) break;

      const candidates = rng.shuffle([...cur.bottleneckCells]);
      const limit = Math.min(candidates.length, 10);
      let hitCell = -1;
      let bestProgressCell = -1;
      let bestStuck = 999;

      for (let k = 0; k < limit; k++) {
        const c = candidates[k]!;
        if (grid[c] !== 0) continue;
        grid[c] = sol[c]!;
        const trial = humanSolve(grid, { recordSteps: false });
        grid[c] = 0;

        if (isHardLogical(trial)) {
          hitCell = c;
          break;
        }
        if (trial.requiresGuess && trial.stuckCellCount < bestStuck) {
          bestStuck = trial.stuckCellCount;
          bestProgressCell = c;
        }
      }

      if (hitCell !== -1) {
        grid[hitCell] = sol[hitCell]!;
        clues++;

        // If 1st clue landed in L6-L10 at 18 clues, add 1 bottleneck-preserving clue to reach 19
        if (clues < 19) {
          const safe18 = rng.shuffle(collectEarlySafePlacements(grid, 6));
          let promoted = false;
          for (let k = 0; k < Math.min(safe18.length, 6); k++) {
            const sc = safe18[k]!;
            if (grid[sc] !== 0) continue;
            grid[sc] = sol[sc]!;
            const check19 = humanSolve(grid, { recordSteps: false });
            if (isHardLogical(check19)) {
              clues++;
              promoted = true;
              break;
            }
            grid[sc] = 0;
          }
          if (!promoted) {
            break;
          }
        }

        if (clues >= 19 && clues <= 23) {
          const final = applySafeTransform(
            gridToString(grid),
            isHardLogical,
            baseSeed,
            record.source_id,
          );
          if (isHardLogical(final.res)) {
            return {
              tier: 'hard',
              source_id: record.source_id,
              puzzle: final.puzzle,
              maxTech: final.res.maxTech,
              maxLevel: final.res.maxLevel,
              flag: final.res.flag,
              score: final.res.score,
              clues,
              addedClues: clues - record.clues,
              rawMaxTech: record.maxTech,
              rawMaxLevel: record.maxLevel,
            };
          }
        }
        break;
      }

      if (bestProgressCell === -1) break;
      grid[bestProgressCell] = sol[bestProgressCell]!;
      clues++;
    }
  }

  return null;
}

/**
 * Prepares a Clue17 puzzle (strictly 17 clues, 0 added clues) with isomorphic transformation.
 */
export function deriveClue17(
  record: Stage2Record,
  baseSeed: number,
  bucket: Clue17Bucket,
): SelectedPuzzleRecord | null {
  if (record.clues !== 17) return null;

  const accepts = (res: HumanSolveResult): boolean => {
    switch (bucket) {
      case 'L6_L10':
        return res.flag === 'L' && res.maxLevel >= 6 && res.maxLevel <= 10;
      case 'L5':
        return res.flag === 'L' && res.maxLevel === 5;
      case 'L4':
        return res.flag === 'L' && res.maxLevel === 4;
      case 'L3':
        return res.flag === 'L' && res.maxLevel === 3;
      case 'G':
        return res.flag === 'G';
    }
  };

  const final = applySafeTransform(
    record.puzzle,
    accepts,
    baseSeed,
    record.source_id,
  );

  if (!accepts(final.res)) return null;

  return {
    tier: 'clue17',
    source_id: record.source_id,
    puzzle: final.puzzle,
    maxTech: final.res.maxTech,
    maxLevel: final.res.maxLevel,
    flag: final.res.flag,
    score: final.res.score,
    clues: countClues(final.puzzle),
    addedClues: 0,
    rawMaxTech: record.maxTech,
    rawMaxLevel: record.maxLevel,
  };
}

export function deriveForTier(
  tier: DifficultyTier,
  record: Stage2Record,
  baseSeed: number,
  options: DeriveOptions = {},
): SelectedPuzzleRecord | null {
  switch (tier) {
    case 'easy':
      return deriveEasy(record, baseSeed, options.easyMode ?? 'any');
    case 'medium':
      return deriveMedium(record, baseSeed, options.mediumTargetTech);
    case 'hard':
      return deriveHard(record, baseSeed);
    case 'clue17':
      return deriveClue17(record, baseSeed, options.clue17Bucket ?? 'L6_L10');
  }
}
