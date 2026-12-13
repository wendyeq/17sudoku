import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TECHNIQUE_ORDER,
  createEmptyTechCounts,
} from '../core/index.ts';
import type { TechniqueCode } from '../core/types.ts';
import type { Stage1Record, Stage2Record, Stage2Stats } from './types.ts';
import type { Stage2Task, Stage2TaskResult } from './worker.ts';
import { WorkerPool, chunkArray } from './worker-pool.ts';

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

export async function runStage2(
  pool: WorkerPool,
  stage1Records: readonly Stage1Record[],
  artifactsDir: string,
): Promise<{ readonly records: Stage2Record[]; readonly stats: Stage2Stats }> {
  const start = performance.now();

  const chunkSize = Math.max(100, Math.min(500, Math.ceil(stage1Records.length / 48)));
  const tasks: Stage2Task[] = chunkArray(stage1Records, chunkSize).map((items) => ({
    kind: 'stage2',
    items,
  }));

  const results = await pool.runBatch<Stage2TaskResult>(tasks);

  const records: Stage2Record[] = [];
  for (const r of results) {
    for (const rec of r.rated) records.push(rec);
  }
  records.sort((a, b) => a.source_id - b.source_id);

  // Aggregate stats
  let logicalCount = 0;
  let guessCount = 0;
  const scoresByTech: Record<TechniqueCode, number[]> = {
    NS: [],
    HS_BOX: [],
    HS_LINE: [],
    LOCKED: [],
    NP: [],
    HP: [],
    NT: [],
    HT: [],
    XW: [],
    XYW: [],
    SF: [],
    GUESS: [],
  };
  const byLevel: Record<number, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
    10: 0,
    99: 0,
  };
  const totalTechniqueSteps = createEmptyTechCounts();

  for (const rec of records) {
    if (rec.flag === 'L') logicalCount++;
    else guessCount++;
    scoresByTech[rec.maxTech].push(rec.score);
    byLevel[rec.maxLevel] = (byLevel[rec.maxLevel] ?? 0) + 1;
    for (const code of TECHNIQUE_ORDER) {
      totalTechniqueSteps[code] += rec.techCounts[code];
    }
  }

  const byTech = {} as Stage2Stats['byTech'];
  for (const code of TECHNIQUE_ORDER) {
    const arr = scoresByTech[code];
    arr.sort((a, b) => a - b);
    byTech[code] = {
      count: arr.length,
      minScore: arr.length > 0 ? arr[0]! : 0,
      maxScore: arr.length > 0 ? arr[arr.length - 1]! : 0,
      medianScore: percentile(arr, 0.5),
      p90Score: percentile(arr, 0.9),
    };
  }

  mkdirSync(artifactsDir, { recursive: true });
  const outPath = join(artifactsDir, 'master_rated.jsonl');
  const jsonl =
    records.length > 0
      ? records.map((r) => JSON.stringify(r)).join('\n') + '\n'
      : '';
  writeFileSync(outPath, jsonl, 'utf8');

  const stats: Stage2Stats = {
    totalRated: records.length,
    logicalCount,
    guessCount,
    elapsedMs: Math.round(performance.now() - start),
    byTech,
    byLevel,
    totalTechniqueSteps,
  };

  return { records, stats };
}
