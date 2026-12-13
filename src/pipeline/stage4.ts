import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  DIFFICULTY_TIERS,
  TECHNIQUE_ORDER,
  createEmptyTechCounts,
  decodeManifest,
  decodePack,
  encodeManifest,
  encodePack,
} from '../core/index.ts';
import type {
  DifficultyTier,
  PackEntry,
  PackManifest,
  PackTierManifest,
} from '../core/types.ts';
import { exactClueOverlap } from './derive.ts';
import type {
  SelectedPuzzleRecord,
  Stage4Stats,
  Stage4TierVerification,
} from './types.ts';
import type { Stage4VerifyTask } from './worker.ts';
import { WorkerPool, chunkArray } from './worker-pool.ts';

const MAX_PACK_BYTES = 100 * 1024; // 100 KB

const TIER_SPEC_RANGES: Record<
  DifficultyTier,
  { readonly clueRange: readonly [number, number]; readonly levelRange: readonly [number, number] }
> = {
  easy: { clueRange: [32, 38], levelRange: [1, 2] },
  medium: { clueRange: [24, 30], levelRange: [3, 5] },
  hard: { clueRange: [19, 23], levelRange: [6, 10] },
  clue17: { clueRange: [17, 17], levelRange: [3, 99] },
};

function sha256Hex(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function checkSameTierNearDuplicates(
  entries: readonly PackEntry[],
  threshold = 14,
): { readonly maxPairOverlap: number; readonly nearDupPairs: number } {
  const n = entries.length;
  const puzzles = entries.map((e) => e.puzzle);
  let maxPairOverlap = 0;
  let nearDupPairs = 0;

  for (let i = 0; i < n - 1; i++) {
    const a = puzzles[i]!;
    for (let j = i + 1; j < n; j++) {
      const ov = exactClueOverlap(a, puzzles[j]!);
      if (ov > maxPairOverlap) maxPairOverlap = ov;
      if (ov >= threshold) nearDupPairs++;
    }
  }
  return { maxPairOverlap, nearDupPairs };
}

export async function runStage4(
  pool: WorkerPool,
  selectedByTier: Record<DifficultyTier, readonly SelectedPuzzleRecord[]>,
  packsDir: string,
  seed: number,
  expectedPerTier?: number,
): Promise<Stage4Stats> {
  const start = performance.now();
  const targetDir = resolve(packsDir);
  const parentDir = dirname(targetDir);
  mkdirSync(parentDir, { recursive: true });
  const stagingDir = mkdtempSync(join(parentDir, '.packs-staging-'));

  try {
    // 1. Export all 4 tier text packs (Scheme A, no solutions) into stagingDir + compute sha256
    const tierManifests = {} as Record<DifficultyTier, PackTierManifest>;
    const writtenFiles: string[] = [];
    let totalPuzzles = 0;

    for (const tier of DIFFICULTY_TIERS) {
      const selected = selectedByTier[tier];
      const entries: PackEntry[] = selected.map((r) => ({
        puzzle: r.puzzle,
        maxTech: r.maxTech,
        score: r.score,
        flag: r.flag,
      }));
      const encoded = encodePack(entries);
      const fileName = `${tier}.txt`;
      const filePath = join(stagingDir, fileName);
      writeFileSync(filePath, encoded, 'utf8');
      writtenFiles.push(fileName);

      const bytes = statSync(filePath).size;
      const sha256 = sha256Hex(Buffer.from(encoded, 'utf8'));
      let logicalCount = 0;
      let guessCount = 0;
      let minScore = entries.length > 0 ? Number.POSITIVE_INFINITY : 0;
      let maxScore = 0;
      for (const e of entries) {
        if (e.flag === 'L') logicalCount++;
        else guessCount++;
        if (e.score < minScore) minScore = e.score;
        if (e.score > maxScore) maxScore = e.score;
      }

      tierManifests[tier] = {
        tier,
        file: fileName,
        count: entries.length,
        bytes,
        sha256,
        clueRange: TIER_SPEC_RANGES[tier].clueRange,
        levelRange: TIER_SPEC_RANGES[tier].levelRange,
        logicalCount,
        guessCount,
        minScore,
        maxScore,
      };
      totalPuzzles += entries.length;
    }

    const manifest: PackManifest = {
      version: 1,
      format: 'pack-a-v1',
      generatedAt: new Date().toISOString(),
      seed,
      totalPuzzles,
      tiers: tierManifests,
    };
    const manifestPath = join(stagingDir, 'pack-index.json');
    writeFileSync(manifestPath, encodeManifest(manifest), 'utf8');
    writtenFiles.push('pack-index.json');

    // 2. Full decode round-trip verification from stagingDir on disk (including sha256)
    const decodedManifest = decodeManifest(readFileSync(manifestPath, 'utf8'));

    // 2a. Check source_id global uniqueness across all selected items
    const sourceIdSet = new Set<number>();
    let totalSelected = 0;
    for (const tier of DIFFICULTY_TIERS) {
      for (const rec of selectedByTier[tier]) {
        totalSelected++;
        sourceIdSet.add(rec.source_id);
      }
    }
    const duplicateSourceIds = totalSelected - sourceIdSet.size;

    // 2b. Verify every exported pack file
    const globalPuzzleSet = new Set<string>();
    let globalDuplicatePuzzles = 0;
    const tierVerifications = {} as Record<DifficultyTier, Stage4TierVerification>;
    const allFailures: string[] = [];

    for (const tier of DIFFICULTY_TIERS) {
      const tierMeta = decodedManifest.tiers[tier];
      const filePath = join(stagingDir, tierMeta.file);
      const rawBuffer = readFileSync(filePath);
      const bytes = rawBuffer.byteLength;
      const actualSha256 = sha256Hex(rawBuffer);
      const sha256Passed = actualSha256 === tierMeta.sha256;
      if (!sha256Passed) {
        allFailures.push(
          `${tier}: sha256 mismatch expected=${tierMeta.sha256} actual=${actualSha256}`,
        );
      }

      const withinSizeLimit = bytes <= MAX_PACK_BYTES;
      if (!withinSizeLimit) {
        allFailures.push(`${tier}: file size ${bytes} exceeds ${MAX_PACK_BYTES} bytes`);
      }

      const rawText = rawBuffer.toString('utf8');
      const entries = decodePack(rawText);
      if (entries.length !== tierMeta.count) {
        allFailures.push(
          `${tier}: decoded count ${entries.length} !== manifest count ${tierMeta.count}`,
        );
      }
      if (expectedPerTier !== undefined && entries.length !== expectedPerTier) {
        allFailures.push(
          `${tier}: count ${entries.length} !== expected ${expectedPerTier}`,
        );
      }

      for (const e of entries) {
        if (globalPuzzleSet.has(e.puzzle)) {
          globalDuplicatePuzzles++;
        } else {
          globalPuzzleSet.add(e.puzzle);
        }
      }

      // Parallel verify uniqueness, exact rating round-trip, and tier bounds
      const chunkSize = Math.max(50, Math.ceil(entries.length / 16));
      const tasks: Stage4VerifyTask[] = chunkArray(entries, chunkSize).map((chunk) => ({
        kind: 'stage4_verify',
        tier,
        entries: chunk,
      }));
      const results = await pool.runBatch(tasks);

      let uniqueSolutionsPassed = true;
      let ratingRoundTripPassed = true;
      let rangeChecksPassed = true;
      let clueMin = entries.length > 0 ? 81 : 0;
      let clueMax = 0;
      let scoreMin = entries.length > 0 ? Number.POSITIVE_INFINITY : 0;
      let scoreMax = 0;
      let logicalCount = 0;
      let guessCount = 0;
      const techDistribution = createEmptyTechCounts();

      for (const r of results) {
        if (!r.uniqueSolutionsPassed) uniqueSolutionsPassed = false;
        if (!r.ratingRoundTripPassed) ratingRoundTripPassed = false;
        if (!r.rangeChecksPassed) rangeChecksPassed = false;
        if (r.clueMin < clueMin) clueMin = r.clueMin;
        if (r.clueMax > clueMax) clueMax = r.clueMax;
        if (r.scoreMin < scoreMin) scoreMin = r.scoreMin;
        if (r.scoreMax > scoreMax) scoreMax = r.scoreMax;
        logicalCount += r.logicalCount;
        guessCount += r.guessCount;
        for (const code of TECHNIQUE_ORDER) {
          techDistribution[code] += r.techDistribution[code];
        }
        for (const f of r.failures) allFailures.push(f);
      }

      // Enforce easy NS <= 50% cap
      if (tier === 'easy' && entries.length > 0 && techDistribution.NS > Math.floor(entries.length * 0.5)) {
        rangeChecksPassed = false;
        allFailures.push(
          `easy: NS count ${techDistribution.NS} exceeds 50% cap (${Math.floor(entries.length * 0.5)})`,
        );
      }

      // Same-tier pairwise near-duplicate verification (< 14 overlapping identical clues)
      const { maxPairOverlap, nearDupPairs } = checkSameTierNearDuplicates(entries, 14);
      if (nearDupPairs > 0) {
        allFailures.push(`${tier}: found ${nearDupPairs} near-duplicate pairs (overlap >= 14)`);
      }

      tierVerifications[tier] = {
        tier,
        file: tierMeta.file,
        count: entries.length,
        bytes,
        maxBytes: MAX_PACK_BYTES,
        sha256: actualSha256,
        sha256Passed,
        withinSizeLimit,
        uniqueSolutionsPassed,
        ratingRoundTripPassed,
        rangeChecksPassed,
        maxPairOverlap,
        nearDupPairs,
        clueMin,
        clueMax,
        scoreMin,
        scoreMax,
        logicalCount,
        guessCount,
        techDistribution,
      };
    }

    if (duplicateSourceIds > 0) {
      allFailures.push(`Global source_id collision: ${duplicateSourceIds} duplicates`);
    }
    if (globalDuplicatePuzzles > 0) {
      allFailures.push(`Global duplicate puzzles across packs: ${globalDuplicatePuzzles}`);
    }

    const allPassed =
      allFailures.length === 0 &&
      duplicateSourceIds === 0 &&
      globalDuplicatePuzzles === 0 &&
      DIFFICULTY_TIERS.every((t) => {
        const v = tierVerifications[t];
        return (
          v.sha256Passed &&
          v.withinSizeLimit &&
          v.uniqueSolutionsPassed &&
          v.ratingRoundTripPassed &&
          v.rangeChecksPassed &&
          v.nearDupPairs === 0
        );
      });

    const stats: Stage4Stats = {
      totalExported: decodedManifest.totalPuzzles,
      uniqueSourceIds: sourceIdSet.size,
      duplicateSourceIds,
      globalDuplicatePuzzles,
      allPassed,
      elapsedMs: Math.round(performance.now() - start),
      tiers: tierVerifications,
    };

    if (!allPassed) {
      throw new Error(`Stage 4 verification failed:\n- ${allFailures.join('\n- ')}`);
    }

    // 3. Verification succeeded: atomically move verified files into targetDir
    mkdirSync(targetDir, { recursive: true });
    for (const fileName of writtenFiles) {
      renameSync(join(stagingDir, fileName), join(targetDir, fileName));
    }

    return stats;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
