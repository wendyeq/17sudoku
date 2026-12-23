import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_CANDIDATES,
  DIAGONAL_TIERS,
  DIAGONAL_TOPOLOGY,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  MAIN_DIAG_CELLS,
  ON_ANTI_DIAG,
  ON_MAIN_DIAG,
  POPCOUNT_512,
  countClues,
  createRng,
  encodeDiagonalManifest,
  encodePack,
  gridToString,
  humanSolve,
  isValidSolution,
  solveBitmask,
  type DiagonalManifest,
  type DiagonalTier,
  type DiagonalTierManifest,
  type PackEntry,
  type SeededRng,
} from '../src/core/index.ts';

const DEFAULT_PER_TIER = 300;
const DEFAULT_SEED = 20261223;

interface CliOptions {
  readonly perTier: number;
  readonly seed: number;
  readonly dryRun: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let perTier = DEFAULT_PER_TIER;
  let seed = DEFAULT_SEED;
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--per-tier' && argv[i + 1]) {
      perTier = Number.parseInt(argv[++i]!, 10);
    } else if (arg === '--seed' && argv[i + 1]) {
      seed = Number.parseInt(argv[++i]!, 10);
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }
  if (!Number.isInteger(perTier) || perTier <= 0) {
    throw new Error(`Invalid --per-tier: ${perTier}`);
  }
  if (!Number.isInteger(seed)) {
    throw new Error(`Invalid --seed: ${seed}`);
  }
  return { perTier, seed, dryRun };
}

/**
 * Generates a random valid complete 9x9 Diagonal Sudoku (Sudoku X) grid using
 * bitmask MRV backtracking seeded with a random permutation on the main diagonal.
 */
function generateFullDiagonalGrid(rng: SeededRng): Uint8Array {
  const topo = DIAGONAL_TOPOLOGY;
  const grid = new Uint8Array(GRID_SIZE);
  const unitUsed = new Uint16Array(29);

  // Seed main diagonal with random permutation 1..9
  const diagDigits = rng.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (let k = 0; k < 9; k++) {
    const cell = MAIN_DIAG_CELLS[k]!;
    const d = diagDigits[k]!;
    const bit = DIGIT_BIT[d]!;
    grid[cell] = d;
    const units = topo.cellUnits[cell]!;
    for (let u = 0; u < units.length; u++) {
      unitUsed[units[u]!]! |= bit;
    }
  }

  // Also seed anti-diagonal (skip center cell 40 which is already filled)
  const centerDigit = grid[40]!;
  const remDigits = rng.shuffle(
    [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => d !== centerDigit),
  );
  // Quick backtrack on remaining 8 anti-diag cells first for better randomness & speed
  const antiEmpty = [8, 16, 24, 32, 48, 56, 64, 72];
  function fillAnti(idx: number): boolean {
    if (idx === antiEmpty.length) return true;
    const cell = antiEmpty[idx]!;
    const units = topo.cellUnits[cell]!;
    let used = 0;
    for (let u = 0; u < units.length; u++) used |= unitUsed[units[u]!]!;
    const order = rng.shuffle(remDigits.slice());
    for (let i = 0; i < order.length; i++) {
      const d = order[i]!;
      const bit = DIGIT_BIT[d]!;
      if ((used & bit) !== 0) continue;
      grid[cell] = d;
      for (let u = 0; u < units.length; u++) unitUsed[units[u]!]! |= bit;
      if (fillAnti(idx + 1)) return true;
      grid[cell] = 0;
      for (let u = 0; u < units.length; u++) unitUsed[units[u]!]! ^= bit;
    }
    return false;
  }
  if (!fillAnti(0)) {
    throw new Error('Failed to seed anti-diagonal');
  }

  // Fill remaining 64 cells via MRV backtracking
  const digitBuf = new Uint8Array(9);
  function fillRest(): boolean {
    let bestCell = -1;
    let bestMask = 0;
    let bestCount = 10;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (grid[i] !== 0) continue;
      const units = topo.cellUnits[i]!;
      let used = 0;
      for (let u = 0; u < units.length; u++) used |= unitUsed[units[u]!]!;
      const mask = ALL_CANDIDATES & ~used;
      const pc = POPCOUNT_512[mask]!;
      if (pc === 0) return false;
      if (pc < bestCount) {
        bestCount = pc;
        bestCell = i;
        bestMask = mask;
        if (pc === 1) break;
      }
    }
    if (bestCell === -1) return true;

    let cnt = 0;
    let m = bestMask;
    while (m !== 0) {
      const bit = m & -m;
      m ^= bit;
      digitBuf[cnt++] = LOWEST_DIGIT_512[bit]!;
    }
    // Copy & shuffle candidate digits when branching (skip shuffle for singles)
    const tries = cnt === 1 ? [digitBuf[0]!] : rng.shuffle(Array.from(digitBuf.subarray(0, cnt)));
    const units = topo.cellUnits[bestCell]!;
    for (let i = 0; i < tries.length; i++) {
      const d = tries[i]!;
      const bit = DIGIT_BIT[d]!;
      grid[bestCell] = d;
      for (let u = 0; u < units.length; u++) unitUsed[units[u]!]! |= bit;
      if (fillRest()) return true;
      grid[bestCell] = 0;
      for (let u = 0; u < units.length; u++) unitUsed[units[u]!]! ^= bit;
    }
    return false;
  }

  if (!fillRest()) {
    throw new Error('Failed to complete diagonal grid');
  }
  return grid;
}

function classifyDiagonalTier(level: number): DiagonalTier | null {
  if (level >= 1 && level <= 2) return 'easy';
  if (level >= 3 && level <= 5) return 'medium';
  if (level >= 6 && level <= 10) return 'hard';
  return null;
}

/**
 * Generates a puzzle by digging from a complete diagonal grid.
 * Uses symmetric pair digging first for aesthetic density on easy/medium,
 * and falls back to single-cell maximal digging for hard puzzles.
 */
function digDiagonalPuzzle(
  full: Uint8Array,
  rng: SeededRng,
  focus: DiagonalTier,
): Uint8Array {
  const grid = new Uint8Array(full);

  if (focus === 'easy') {
    const order = rng.shuffle(Array.from({ length: GRID_SIZE }, (_, i) => i));
    const targetClues = 28 + rng.nextInt(10); // 28..37 clues
    let clues = GRID_SIZE;
    for (const cell of order) {
      if (clues <= targetClues) break;
      const saved = grid[cell]!;
      if (saved === 0) continue;
      grid[cell] = 0;
      if (solveBitmask(grid, 2, 'diagonal').status === 'unique') {
        clues--;
      } else {
        grid[cell] = saved;
      }
    }
    return grid;
  }

  // For medium & hard: dig aggressively (optionally remove diagonal cells with higher priority
  // on hard so diagonal constraints stay active instead of degenerating into classic sudoku).
  const cells = Array.from({ length: GRID_SIZE }, (_, i) => i);
  rng.shuffle(cells);
  if (focus === 'hard') {
    // Slightly prioritize digging non-diag or diag symmetrically; first try clearing 180-deg pairs
    // up to a point, then single-cell dig to local minimum.
    const half = Array.from({ length: 41 }, (_, i) => i);
    rng.shuffle(half);
    for (const c of half) {
      const mirror = GRID_SIZE - 1 - c;
      if (c === mirror) {
        const s = grid[c]!;
        if (s === 0) continue;
        grid[c] = 0;
        if (solveBitmask(grid, 2, 'diagonal').status !== 'unique') grid[c] = s;
      } else {
        const s1 = grid[c]!;
        const s2 = grid[mirror]!;
        if (s1 === 0 || s2 === 0) continue;
        grid[c] = 0;
        grid[mirror] = 0;
        if (solveBitmask(grid, 2, 'diagonal').status !== 'unique') {
          grid[c] = s1;
          grid[mirror] = s2;
        }
      }
    }
  }

  // Finish single-cell dig down to target or local minimal
  const minClues = focus === 'medium' ? 23 + rng.nextInt(7) : 16;
  let clues = countClues(grid);
  for (const cell of cells) {
    if (clues <= minClues) break;
    const saved = grid[cell]!;
    if (saved === 0) continue;
    grid[cell] = 0;
    if (solveBitmask(grid, 2, 'diagonal').status === 'unique') {
      clues--;
    } else {
      grid[cell] = saved;
    }
  }

  return grid;
}

/**
 * Checks whether a puzzle actually benefits from diagonal constraints (not trivially
 * identical to a classic board where diagonal never fires). Used softly as a quality signal.
 */
function hasDiagonalClueBalance(grid: Uint8Array): boolean {
  let diagClues = 0;
  for (let i = 0; i < GRID_SIZE; i++) {
    if (grid[i] !== 0 && (ON_MAIN_DIAG[i] === 1 || ON_ANTI_DIAG[i] === 1)) {
      diagClues++;
    }
  }
  return diagClues <= 12;
}

function buildTierManifest(tier: DiagonalTier, entries: readonly PackEntry[]): {
  readonly meta: DiagonalTierManifest;
  readonly content: string;
} {
  const content = encodePack(entries);
  const bytes = Buffer.byteLength(content, 'utf8');
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');

  let minClues = Number.POSITIVE_INFINITY;
  let maxClues = 0;
  let minLevel = Number.POSITIVE_INFINITY;
  let maxLevel = 0;
  let minScore = Number.POSITIVE_INFINITY;
  let maxScore = 0;
  let logicalCount = 0;
  let guessCount = 0;

  for (const e of entries) {
    const clues = countClues(e.puzzle);
    if (clues < minClues) minClues = clues;
    if (clues > maxClues) maxClues = clues;
    const res = humanSolve(e.puzzle, { variant: 'diagonal', recordSteps: false });
    if (res.maxLevel < minLevel) minLevel = res.maxLevel;
    if (res.maxLevel > maxLevel) maxLevel = res.maxLevel;
    if (e.score < minScore) minScore = e.score;
    if (e.score > maxScore) maxScore = e.score;
    if (e.flag === 'L') logicalCount++;
    else guessCount++;
  }

  return {
    content,
    meta: {
      tier,
      file: `diagonal-${tier}.txt`,
      count: entries.length,
      bytes,
      sha256,
      clueRange: [minClues, maxClues],
      levelRange: [minLevel, maxLevel],
      logicalCount,
      guessCount,
      minScore,
      maxScore,
    },
  };
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const rng = createRng(opts.seed);
  const startedAt = Date.now();

  const buckets: Record<DiagonalTier, PackEntry[]> = {
    easy: [],
    medium: [],
    hard: [],
  };
  const seen = new Set<string>();
  const levelHist = new Map<number, number>();
  let generatedGrids = 0;
  let digAttempts = 0;
  let classicUniqueCount = 0;

  // Phase 1: Fill hard bucket first (and opportunistically harvest easy/medium puzzles!)
  while (
    buckets.easy.length < opts.perTier ||
    buckets.medium.length < opts.perTier ||
    buckets.hard.length < opts.perTier
  ) {
    const focus: DiagonalTier =
      buckets.hard.length < opts.perTier
        ? 'hard'
        : buckets.medium.length < opts.perTier
          ? 'medium'
          : 'easy';

    const full = generateFullDiagonalGrid(rng);
    generatedGrids++;
    if (!isValidSolution(full, 'diagonal')) {
      throw new Error('Generated grid failed diagonal validation');
    }

    // Reuse each full grid up to 6 times when hunting hard puzzles to amortize grid gen cost
    const triesPerGrid = focus === 'hard' ? 6 : 1;
    for (let t = 0; t < triesPerGrid; t++) {
      if (buckets[focus].length >= opts.perTier) break;
      const puzzle = digDiagonalPuzzle(full, rng, focus);
      digAttempts++;

      const puzzleStr = gridToString(puzzle);
      if (seen.has(puzzleStr)) continue;

      const human = humanSolve(puzzle, { variant: 'diagonal', recordSteps: false });
      if (!human.solved || human.requiresGuess || human.flag !== 'L') continue;

      const tier = classifyDiagonalTier(human.maxLevel);
      if (!tier || buckets[tier].length >= opts.perTier) continue;

      const clues = countClues(puzzle);
      // Keep visually approachable clue densities for easy/medium instead of harvesting 16-clue hard digs
      if (tier === 'easy' && clues < 26) continue;
      if (tier === 'medium' && clues < 20) continue;

      // Mild quality filter on medium/hard: skip degenerate boards with too many diagonal givens
      if (tier !== 'easy' && !hasDiagonalClueBalance(puzzle)) continue;

      // Double-check uniqueness under diagonal rules
      const bit = solveBitmask(puzzle, 2, 'diagonal');
      if (bit.status !== 'unique') continue;

      // Track how many are diagonal-specific (multiple solutions under classic rules)
      if (solveBitmask(puzzle, 2, 'classic').status !== 'unique') {
        classicUniqueCount++;
      }

      seen.add(puzzleStr);
      levelHist.set(human.maxLevel, (levelHist.get(human.maxLevel) ?? 0) + 1);
      buckets[tier].push({
        puzzle: puzzleStr,
        maxTech: human.maxTech,
        score: human.score,
        flag: 'L',
      });
    }
  }

  // Sort each bucket by score ascending for smooth progression
  for (const tier of DIAGONAL_TIERS) {
    buckets[tier].sort((a, b) => a.score - b.score || a.puzzle.localeCompare(b.puzzle));
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  const totalPuzzles =
    buckets.easy.length + buckets.medium.length + buckets.hard.length;

  console.log(
    `Generated ${totalPuzzles} diagonal puzzles in ${elapsedSec}s (grids=${generatedGrids}, digs=${digAttempts}, diag-only-unique=${classicUniqueCount}/${totalPuzzles})`,
  );
  console.log(
    'Level histogram:',
    Array.from(levelHist.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([lvl, cnt]) => `L${lvl}:${cnt}`)
      .join(' '),
  );

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const packsDir = resolve(scriptDir, '../public/packs');
  if (!opts.dryRun) {
    mkdirSync(packsDir, { recursive: true });
  }

  const tiersMeta = {} as Record<DiagonalTier, DiagonalTierManifest>;
  let totalBytes = 0;

  for (const tier of DIAGONAL_TIERS) {
    const { meta, content } = buildTierManifest(tier, buckets[tier]);
    tiersMeta[tier] = meta;
    totalBytes += meta.bytes;
    console.log(
      `  ${meta.file}: ${meta.count} puzzles · L${meta.levelRange[0]}-L${meta.levelRange[1]} · clues ${meta.clueRange[0]}-${meta.clueRange[1]} · score ${meta.minScore}-${meta.maxScore} · ${(meta.bytes / 1024).toFixed(1)} KB`,
    );
    if (!opts.dryRun) {
      writeFileSync(resolve(packsDir, meta.file), content, 'utf8');
    }
  }

  const manifest: DiagonalManifest = {
    version: 1,
    format: 'pack-a-v1',
    variant: 'diagonal',
    generatedAt: new Date().toISOString(),
    seed: opts.seed,
    totalPuzzles,
    tiers: tiersMeta,
  };

  if (!opts.dryRun) {
    writeFileSync(
      resolve(packsDir, 'diagonal-index.json'),
      encodeDiagonalManifest(manifest),
      'utf8',
    );
    console.log(
      `✓ Wrote diagonal-index.json + 3 shards (${(totalBytes / 1024).toFixed(1)} KB total); pack-index.json untouched`,
    );
  } else {
    console.log('(dry-run: no files written)');
  }
}

main();
