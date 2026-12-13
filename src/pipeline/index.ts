import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDistributionReport } from './report.ts';
import { runStage1 } from './stage1.ts';
import { runStage2 } from './stage2.ts';
import { runStage3 } from './stage3.ts';
import { runStage4 } from './stage4.ts';
import type {
  PipelineOptions,
  Stage1Stats,
  Stage2Stats,
  Stage3Stats,
  Stage4Stats,
} from './types.ts';
import { WorkerPool } from './worker-pool.ts';

export const DEFAULT_SEED = 20261212;

export interface PipelineRunResult {
  readonly stage1: Stage1Stats;
  readonly stage2: Stage2Stats;
  readonly stage3: Stage3Stats;
  readonly stage4: Stage4Stats;
  readonly reportPath: string;
}

export function parseCliArgs(argv: readonly string[], cwd = process.cwd()): PipelineOptions {
  let seed = DEFAULT_SEED;
  let sample: number | undefined;
  let workers = Math.max(1, Math.min(availableParallelism(), 8));
  let targetPerTier: number | undefined;
  let inputPath = resolve(cwd, 'sudoku17.txt');
  let artifactsDir = resolve(cwd, 'artifacts');
  let packsDir = resolve(cwd, 'public/packs');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--sample') {
      const val = argv[++i];
      if (!val || !/^\d+$/.test(val) || Number.parseInt(val, 10) <= 0) {
        throw new Error(`Invalid --sample value: ${String(val)}`);
      }
      sample = Number.parseInt(val, 10);
    } else if (arg === '--seed') {
      const val = argv[++i];
      if (!val || !/^-?\d+$/.test(val)) {
        throw new Error(`Invalid --seed value: ${String(val)}`);
      }
      seed = Number.parseInt(val, 10);
    } else if (arg === '--workers') {
      const val = argv[++i];
      if (!val || !/^\d+$/.test(val) || Number.parseInt(val, 10) <= 0) {
        throw new Error(`Invalid --workers value: ${String(val)}`);
      }
      workers = Number.parseInt(val, 10);
    } else if (arg === '--target') {
      const val = argv[++i];
      if (!val || !/^\d+$/.test(val) || Number.parseInt(val, 10) <= 0) {
        throw new Error(`Invalid --target value: ${String(val)}`);
      }
      targetPerTier = Number.parseInt(val, 10);
    } else if (arg === '--input') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --input');
      inputPath = resolve(cwd, val);
    } else if (arg === '--artifacts') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --artifacts');
      artifactsDir = resolve(cwd, val);
    } else if (arg === '--packs') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --packs');
      packsDir = resolve(cwd, val);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    inputPath,
    artifactsDir,
    packsDir,
    seed,
    sample,
    workers,
    targetPerTier,
  };
}

export async function runPipeline(options: PipelineOptions): Promise<PipelineRunResult> {
  if (!existsSync(options.inputPath)) {
    throw new Error(
      `Pipeline input file not found: ${options.inputPath}. Place sudoku17.txt in the project root or pass --input <path>.`,
    );
  }
  const totalStart = performance.now();
  const pool = new WorkerPool(options.workers);

  try {
    console.log(
      `[pipeline] Starting (input=${options.inputPath}, sample=${options.sample ?? 'full'}, seed=${options.seed}, workers=${options.workers})`,
    );

    // Stage 1
    const s1 = await runStage1(
      pool,
      options.inputPath,
      options.artifactsDir,
      options.sample,
    );
    console.log(
      `[stage1] Valid unique: ${s1.stats.validCount}/${s1.stats.totalLines} (invalid=${s1.stats.invalidFormatCount}, none=${s1.stats.noSolutionCount}, multi=${s1.stats.multipleSolutionCount}) in ${s1.stats.elapsedMs}ms`,
    );

    // Stage 2
    const s2 = await runStage2(pool, s1.records, options.artifactsDir);
    console.log(
      `[stage2] Rated: ${s2.stats.totalRated} (logical=${s2.stats.logicalCount}, guess=${s2.stats.guessCount}) in ${s2.stats.elapsedMs}ms`,
    );

    // Write Stage 2 report immediately
    writeDistributionReport(options.artifactsDir, {
      inputPath: options.inputPath,
      seed: options.seed,
      sample: options.sample,
      stage1: s1.stats,
      stage2: s2.stats,
    });

    // Stage 3
    const s3 = await runStage3(pool, s2.records, options.artifactsDir, {
      seed: options.seed,
      isSample: options.sample !== undefined,
      targetPerTier: options.targetPerTier,
    });
    console.log(
      `[stage3] Deduped: ${s3.stats.dedupedCount}/${s3.stats.inputCount} (removed ${s3.stats.removedNearDupCount}) | clue17=${s3.stats.tierCounts.clue17} (L6-10=${s3.stats.clue17L6ToL10Count}, L5=${s3.stats.clue17L5Count}, L4=${s3.stats.clue17L4Count}, L3=${s3.stats.clue17L3FallbackCount}, G=${s3.stats.clue17GuessFallbackCount}), hard=${s3.stats.tierCounts.hard} (rawHigh=${s3.stats.hardFromRawHighCount}, L99=${s3.stats.hardFromL99Count}), medium=${s3.stats.tierCounts.medium} (LOCKED=${s3.stats.mediumQuotaCounts.LOCKED}, NP=${s3.stats.mediumQuotaCounts.NP}, HP=${s3.stats.mediumQuotaCounts.HP}), easy=${s3.stats.tierCounts.easy} (NS=${s3.stats.easyNsCount}, HS=${s3.stats.easyHsCount}) in ${s3.stats.elapsedMs}ms`,
    );
    for (const w of s3.stats.warnings) {
      console.warn(`[stage3][WARN] ${w}`);
    }

    // Stage 4
    const expectedPerTier =
      options.sample === undefined ? s3.stats.targetPerTier : undefined;
    const s4 = await runStage4(
      pool,
      s3.selectedByTier,
      options.packsDir,
      options.seed,
      expectedPerTier,
    );
    console.log(
      `[stage4] Exported & verified ${s4.totalExported} puzzles (unique source_id=${s4.uniqueSourceIds}, dup_puzzles=${s4.globalDuplicatePuzzles}, allPassed=${s4.allPassed}) in ${s4.elapsedMs}ms`,
    );

    // Update final complete distribution report
    const reportPath = writeDistributionReport(options.artifactsDir, {
      inputPath: options.inputPath,
      seed: options.seed,
      sample: options.sample,
      stage1: s1.stats,
      stage2: s2.stats,
      stage3: s3.stats,
      stage4: s4,
    });

    const totalMs = Math.round(performance.now() - totalStart);
    console.log(`[pipeline] Completed in ${totalMs}ms. Report: ${reportPath}`);

    return {
      stage1: s1.stats,
      stage2: s2.stats,
      stage3: s3.stats,
      stage4: s4,
      reportPath,
    };
  } finally {
    await pool.close();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  runPipeline(opts).catch((err) => {
    console.error('[pipeline] Fatal error:', err);
    process.exitCode = 1;
  });
}
