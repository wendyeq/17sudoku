import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeManifest, decodePack } from '../src/core/pack-codec.ts';
import { dedupeSlidingWindow, exactClueOverlap } from '../src/pipeline/derive.ts';
import { DEFAULT_SEED, parseCliArgs, runPipeline } from '../src/pipeline/index.ts';
import { runStage4 } from '../src/pipeline/stage4.ts';
import { WorkerPool } from '../src/pipeline/worker-pool.ts';

const LINE1 =
  '000000010400000000020000000000050407008000300001090000300400200050100000000806000';
const LINE2 =
  '000000010400000000020000000000050604008000300001090000300400200050100000000807000';

describe('pipeline helpers, WorkerPool & end-to-end sample', () => {
  it('computes exactClueOverlap and filters ±50 window near-duplicates accurately', () => {
    expect(exactClueOverlap(LINE1, LINE2)).toBe(14);
    expect(exactClueOverlap(LINE1, LINE1)).toBe(17);

    const r1 = dedupeSlidingWindow(
      [
        { source_id: 1, puzzle: LINE1 },
        { source_id: 51, puzzle: LINE2 },
      ],
      50,
      14,
    );
    expect(r1.kept).toHaveLength(1);
    expect(r1.removedCount).toBe(1);

    const r2 = dedupeSlidingWindow(
      [
        { source_id: 1, puzzle: LINE1 },
        { source_id: 52, puzzle: LINE2 },
      ],
      50,
      14,
    );
    expect(r2.kept).toHaveLength(2);
    expect(r2.removedCount).toBe(0);

    const modified13 = LINE2.slice(0, 9) + '0' + LINE2.slice(10);
    expect(exactClueOverlap(LINE1, modified13)).toBe(13);
    const r3 = dedupeSlidingWindow(
      [
        { source_id: 1, puzzle: LINE1 },
        { source_id: 2, puzzle: modified13 },
      ],
      50,
      14,
    );
    expect(r3.kept).toHaveLength(2);
    expect(r3.removedCount).toBe(0);
  });

  it('parses CLI args and rejects invalid values', () => {
    const defaults = parseCliArgs([], '/tmp/work');
    expect(defaults.seed).toBe(DEFAULT_SEED);
    expect(defaults.sample).toBeUndefined();

    const custom = parseCliArgs(
      ['--sample', '250', '--seed', '42', '--workers', '2'],
      '/tmp/work',
    );
    expect(custom.sample).toBe(250);
    expect(custom.seed).toBe(42);
    expect(custom.workers).toBe(2);

    expect(() => parseCliArgs(['--sample', '0'])).toThrow();
    expect(() => parseCliArgs(['--seed', 'abc'])).toThrow();
    expect(() => parseCliArgs(['--unknown'])).toThrow();
  });

  it('WorkerPool rejects active & queued tasks cleanly on worker exit/crash and close', async () => {
    const tmp = mkdtempSync(join(tmpdir(), '17sudoku-pool-'));
    try {
      // Crashing worker script that exits immediately on receiving a message
      const crashWorkerPath = join(tmp, 'crash-worker.mjs');
      writeFileSync(
        crashWorkerPath,
        `import { parentPort } from 'node:worker_threads';\nparentPort.on('message', () => { process.exit(2); });\n`,
        'utf8',
      );
      const pool = new WorkerPool(2, pathToFileURL(crashWorkerPath));
      const dummyTask = { kind: 'stage1' as const, items: [] };

      // Dispatch 4 tasks across 2 workers (2 active + 2 queued) -> ALL must reject cleanly without hanging
      const settled = await Promise.allSettled([
        pool.run(dummyTask),
        pool.run(dummyTask),
        pool.run(dummyTask),
        pool.run(dummyTask),
      ]);
      for (const s of settled) {
        expect(s.status).toBe('rejected');
      }
      await pool.close();

      // Calling run() after close rejects immediately
      await expect(pool.run(dummyTask)).rejects.toThrow(/closed/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('runs full 4-stage pipeline end-to-end with updated slotting, hard 19-23, easy NS<=50%, and sha256', async () => {
    const tmp = mkdtempSync(join(tmpdir(), '17sudoku-test-'));
    try {
      const artifactsDir = join(tmp, 'artifacts');
      const packsDir = join(tmp, 'packs');
      const clue17Entries = decodePack(
        readFileSync(resolve(process.cwd(), 'public/packs/clue17.txt'), 'utf8'),
      );
      const sampleInputPath = join(tmp, 'sample17.txt');
      writeFileSync(
        sampleInputPath,
        clue17Entries.map((entry) => entry.puzzle).join('\n') + '\n',
        'utf8',
      );
      const result = await runPipeline({
        inputPath: sampleInputPath,
        artifactsDir,
        packsDir,
        seed: DEFAULT_SEED,
        sample: 400,
        workers: 2,
        targetPerTier: 10,
      });

      expect(result.stage1.validCount).toBe(400);
      expect(result.stage2.totalRated).toBe(400);
      expect(result.stage4.allPassed).toBe(true);
      expect(result.stage4.duplicateSourceIds).toBe(0);
      expect(result.stage4.globalDuplicatePuzzles).toBe(0);

      // Verify hard is strictly 19..23 clues (never 17!)
      expect(result.stage4.tiers.hard.clueMin).toBeGreaterThanOrEqual(19);
      expect(result.stage4.tiers.hard.clueMax).toBeLessThanOrEqual(23);

      // Verify clue17 is strictly 17 clues
      expect(result.stage4.tiers.clue17.clueMin).toBe(17);
      expect(result.stage4.tiers.clue17.clueMax).toBe(17);

      // Verify easy NS <= 50%
      expect(result.stage4.tiers.easy.techDistribution.NS).toBeLessThanOrEqual(
        Math.floor(result.stage4.tiers.easy.count * 0.5),
      );

      expect(existsSync(join(artifactsDir, 'stage1_valid.jsonl'))).toBe(true);
      expect(existsSync(join(artifactsDir, 'master_rated.jsonl'))).toBe(true);
      expect(existsSync(join(artifactsDir, 'distribution_report.md'))).toBe(true);

      const manifest = decodeManifest(readFileSync(join(packsDir, 'pack-index.json'), 'utf8'));
      expect(manifest.seed).toBe(DEFAULT_SEED);
      expect(manifest.totalPuzzles).toBe(result.stage4.totalExported);

      for (const tier of ['easy', 'medium', 'hard', 'clue17'] as const) {
        expect(manifest.tiers[tier].sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(result.stage4.tiers[tier].sha256Passed).toBe(true);
        const entries = decodePack(readFileSync(join(packsDir, `${tier}.txt`), 'utf8'));
        expect(entries.length).toBe(manifest.tiers[tier].count);
        expect(entries.length).toBeGreaterThan(0);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('produces identical pack SHA-256 across different worker counts for the same seed', async () => {
    const tmp = mkdtempSync(join(tmpdir(), '17sudoku-det-'));
    try {
      const clue17Entries = decodePack(
        readFileSync(resolve(process.cwd(), 'public/packs/clue17.txt'), 'utf8'),
      );
      const sampleInputPath = join(tmp, 'sample17.txt');
      writeFileSync(
        sampleInputPath,
        clue17Entries.slice(-80).map((entry) => entry.puzzle).join('\n') + '\n',
        'utf8',
      );

      const r1 = await runPipeline({
        inputPath: sampleInputPath,
        artifactsDir: join(tmp, 'art1'),
        packsDir: join(tmp, 'packs1'),
        seed: DEFAULT_SEED,
        sample: 80,
        workers: 1,
        targetPerTier: 2,
      });
      const r2 = await runPipeline({
        inputPath: sampleInputPath,
        artifactsDir: join(tmp, 'art2'),
        packsDir: join(tmp, 'packs2'),
        seed: DEFAULT_SEED,
        sample: 80,
        workers: 2,
        targetPerTier: 2,
      });

      for (const tier of ['easy', 'medium', 'hard', 'clue17'] as const) {
        expect(r1.stage4.tiers[tier].sha256).toBe(r2.stage4.tiers[tier].sha256);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15_000);

  it('does not overwrite existing packsDir when Stage 4 verification fails', async () => {
    const tmp = mkdtempSync(join(tmpdir(), '17sudoku-atomic-'));
    const pool = new WorkerPool(1);
    try {
      const packsDir = join(tmp, 'packs');
      mkdirSync(packsDir, { recursive: true });
      const sentinelPath = join(packsDir, 'easy.txt');
      writeFileSync(sentinelPath, 'sentinel-content\n', 'utf8');

      await expect(
        runStage4(
          pool,
          { easy: [], medium: [], hard: [], clue17: [] },
          packsDir,
          DEFAULT_SEED,
          5, // expectedPerTier=5 forces verification failure
        ),
      ).rejects.toThrow(/Stage 4 verification failed/);

      expect(readFileSync(sentinelPath, 'utf8')).toBe('sentinel-content\n');
      expect(existsSync(join(packsDir, 'pack-index.json'))).toBe(false);
      // No leaked staging temp directory left behind
      expect(readdirSync(tmp).filter((name) => name.startsWith('.packs-staging-'))).toEqual([]);
    } finally {
      await pool.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
