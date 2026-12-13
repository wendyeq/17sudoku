import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Stage1Record, Stage1Stats } from './types.ts';
import type { Stage1Task, Stage1TaskResult } from './worker.ts';
import { WorkerPool, chunkArray } from './worker-pool.ts';

export async function runStage1(
  pool: WorkerPool,
  inputPath: string,
  artifactsDir: string,
  sample?: number,
): Promise<{ readonly records: Stage1Record[]; readonly stats: Stage1Stats }> {
  const start = performance.now();
  const raw = readFileSync(inputPath, 'utf8');
  let lines = raw.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  if (sample !== undefined) {
    lines = lines.slice(0, sample);
  }

  const indexed = lines.map((line, idx) => ({
    source_id: idx + 1,
    line,
  }));

  const chunkSize = Math.max(100, Math.min(1000, Math.ceil(indexed.length / 32)));
  const tasks: Stage1Task[] = chunkArray(indexed, chunkSize).map((items) => ({
    kind: 'stage1',
    items,
  }));

  const results = await pool.runBatch<Stage1TaskResult>(tasks);

  const records: Stage1Record[] = [];
  let invalidFormatCount = 0;
  let noSolutionCount = 0;
  let multipleSolutionCount = 0;

  for (const r of results) {
    for (const rec of r.valid) records.push(rec);
    invalidFormatCount += r.invalidFormatCount;
    noSolutionCount += r.noSolutionCount;
    multipleSolutionCount += r.multipleSolutionCount;
  }

  // Ensure deterministic ascending source_id order
  records.sort((a, b) => a.source_id - b.source_id);

  mkdirSync(artifactsDir, { recursive: true });
  const outPath = join(artifactsDir, 'stage1_valid.jsonl');
  const jsonl =
    records.length > 0
      ? records.map((r) => JSON.stringify(r)).join('\n') + '\n'
      : '';
  writeFileSync(outPath, jsonl, 'utf8');

  const stats: Stage1Stats = {
    totalLines: indexed.length,
    validCount: records.length,
    invalidFormatCount,
    noSolutionCount,
    multipleSolutionCount,
    elapsedMs: Math.round(performance.now() - start),
  };

  return { records, stats };
}
