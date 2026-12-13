import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRng } from '../core/index.ts';
import type { DifficultyTier } from '../core/types.ts';
import { dedupeSlidingWindow } from './derive.ts';
import type { DeriveOptions } from './derive.ts';
import type {
  SelectedPuzzleRecord,
  Stage2Record,
  Stage3Stats,
} from './types.ts';
import type { Stage3DeriveTask, Stage3DeriveTaskResult } from './worker.ts';
import { WorkerPool, chunkArray } from './worker-pool.ts';

async function selectByBatchedDerivation(
  pool: WorkerPool,
  tier: DifficultyTier,
  candidates: readonly Stage2Record[],
  needed: number,
  seed: number,
  usedSourceIds: Set<number>,
  deriveOptions?: DeriveOptions,
  acceptFilter?: (item: SelectedPuzzleRecord) => boolean,
): Promise<SelectedPuzzleRecord[]> {
  if (needed <= 0) return [];
  const selected: SelectedPuzzleRecord[] = [];
  let cursor = 0;

  while (selected.length < needed && cursor < candidates.length) {
    const remaining = needed - selected.length;
    const batchSize = Math.min(
      candidates.length - cursor,
      Math.max(remaining * 2, 160),
    );
    const batch: Stage2Record[] = [];
    while (batch.length < batchSize && cursor < candidates.length) {
      const rec = candidates[cursor++]!;
      if (!usedSourceIds.has(rec.source_id)) {
        batch.push(rec);
      }
    }
    if (batch.length === 0) break;

    const chunkSize = Math.max(16, Math.ceil(batch.length / 16));
    const tasks: Stage3DeriveTask[] = chunkArray(batch, chunkSize).map((items) => ({
      kind: 'stage3_derive',
      tier,
      seed,
      deriveOptions,
      items,
    }));

    const chunkResults = await pool.runBatch<Stage3DeriveTaskResult>(tasks);

    outer: for (const cr of chunkResults) {
      for (const item of cr.results) {
        if (item === null) continue;
        if (usedSourceIds.has(item.source_id)) continue;
        if (acceptFilter && !acceptFilter(item)) continue;
        usedSourceIds.add(item.source_id);
        selected.push(item);
        if (selected.length >= needed) break outer;
      }
    }
  }

  return selected;
}

export async function runStage3(
  pool: WorkerPool,
  stage2Records: readonly Stage2Record[],
  artifactsDir: string,
  options: {
    readonly seed: number;
    readonly isSample: boolean;
    readonly targetPerTier?: number;
  },
): Promise<{
  readonly selectedByTier: Record<DifficultyTier, SelectedPuzzleRecord[]>;
  readonly stats: Stage3Stats;
}> {
  const start = performance.now();

  // 1. Sliding window ±50 near-duplicate removal (exact clue overlap >= 14 -> keep 1)
  const { kept: deduped, removedCount: removedNearDupCount } = dedupeSlidingWindow(
    stage2Records,
    50,
    14,
  );

  // 2. Fixed-seed global shuffle (also defines deterministic tie-break order)
  const shuffled = createRng(options.seed).shuffle([...deduped]);
  const shuffleOrder = new Map<number, number>();
  for (let i = 0; i < shuffled.length; i++) {
    shuffleOrder.set(shuffled[i]!.source_id, i);
  }

  const byScoreDesc = (a: Stage2Record, b: Stage2Record): number =>
    b.score - a.score || (shuffleOrder.get(a.source_id)! - shuffleOrder.get(b.source_id)!);

  const byLevelThenScoreDesc = (a: Stage2Record, b: Stage2Record): number =>
    b.maxLevel - a.maxLevel || byScoreDesc(a, b);

  // 3. Determine per-tier target count
  const targetPerTier =
    options.targetPerTier ??
    (options.isSample
      ? Math.min(1000, Math.max(1, Math.floor(shuffled.length / 5)))
      : 1000);

  const usedSourceIds = new Set<number>();
  const warnings: string[] = [];

  // =========================================================================
  // Slot 1 (FIRST): clue17 — strictly 17 clues, 0 added clues
  // Priority: hardest pure-logical L6-L10 -> high-score L5 -> L4 -> L3 -> G
  // =========================================================================
  const clue17Selected: SelectedPuzzleRecord[] = [];

  const rawL6ToL10 = shuffled
    .filter((r) => r.clues === 17 && r.flag === 'L' && r.maxLevel >= 6 && r.maxLevel <= 10)
    .sort(byLevelThenScoreDesc);
  const c17L6ToL10 = await selectByBatchedDerivation(
    pool,
    'clue17',
    rawL6ToL10,
    targetPerTier,
    options.seed,
    usedSourceIds,
    { clue17Bucket: 'L6_L10' },
  );
  clue17Selected.push(...c17L6ToL10);

  let clue17L5Count = 0;
  if (clue17Selected.length < targetPerTier) {
    const rawL5 = shuffled
      .filter((r) => r.clues === 17 && r.flag === 'L' && r.maxLevel === 5 && !usedSourceIds.has(r.source_id))
      .sort(byScoreDesc);
    const picked = await selectByBatchedDerivation(
      pool,
      'clue17',
      rawL5,
      targetPerTier - clue17Selected.length,
      options.seed,
      usedSourceIds,
      { clue17Bucket: 'L5' },
    );
    clue17L5Count = picked.length;
    clue17Selected.push(...picked);
  }

  let clue17L4Count = 0;
  if (clue17Selected.length < targetPerTier) {
    const rawL4 = shuffled
      .filter((r) => r.clues === 17 && r.flag === 'L' && r.maxLevel === 4 && !usedSourceIds.has(r.source_id))
      .sort(byScoreDesc);
    const picked = await selectByBatchedDerivation(
      pool,
      'clue17',
      rawL4,
      targetPerTier - clue17Selected.length,
      options.seed,
      usedSourceIds,
      { clue17Bucket: 'L4' },
    );
    clue17L4Count = picked.length;
    clue17Selected.push(...picked);
  }

  let clue17L3FallbackCount = 0;
  if (clue17Selected.length < targetPerTier) {
    const rawL3 = shuffled
      .filter((r) => r.clues === 17 && r.flag === 'L' && r.maxLevel === 3 && !usedSourceIds.has(r.source_id))
      .sort(byScoreDesc);
    const picked = await selectByBatchedDerivation(
      pool,
      'clue17',
      rawL3,
      targetPerTier - clue17Selected.length,
      options.seed,
      usedSourceIds,
      { clue17Bucket: 'L3' },
    );
    clue17L3FallbackCount = picked.length;
    clue17Selected.push(...picked);
    if (picked.length > 0) {
      warnings.push(
        `clue17 L4-L10 pool insufficient; downgraded ${picked.length} puzzles from L3 (LOCKED).`,
      );
    }
  }

  let clue17GuessFallbackCount = 0;
  if (clue17Selected.length < targetPerTier) {
    const rawG = shuffled
      .filter((r) => r.clues === 17 && r.flag === 'G' && !usedSourceIds.has(r.source_id))
      .sort(byScoreDesc);
    const picked = await selectByBatchedDerivation(
      pool,
      'clue17',
      rawG,
      targetPerTier - clue17Selected.length,
      options.seed,
      usedSourceIds,
      { clue17Bucket: 'G' },
    );
    clue17GuessFallbackCount = picked.length;
    clue17Selected.push(...picked);
    if (picked.length > 0) {
      warnings.push(
        `clue17 logical pool insufficient; downgraded ${picked.length} puzzles from G (GUESS / L99).`,
      );
    }
  }

  // Deterministically interleave clue17 puzzles
  createRng((options.seed ^ 0x171717) >>> 0).shuffle(clue17Selected);

  // =========================================================================
  // Slot 2 (SECOND): hard — strictly 19-23 clues (2-6 added), L6-L10, flag L
  // Derived from remaining L6-L10 and L99 puzzles so it never overlaps clue17
  // =========================================================================
  const hardCandidates = [
    ...shuffled.filter(
      (r) => !usedSourceIds.has(r.source_id) && r.flag === 'L' && r.maxLevel >= 6 && r.maxLevel <= 10,
    ),
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.flag === 'G'),
  ];
  const hardSelected = await selectByBatchedDerivation(
    pool,
    'hard',
    hardCandidates,
    targetPerTier,
    options.seed,
    usedSourceIds,
  );
  let hardFromRawHighCount = 0;
  let hardFromL99Count = 0;
  for (const rec of hardSelected) {
    if (rec.rawMaxLevel === 99) hardFromL99Count++;
    else hardFromRawHighCount++;
  }
  createRng((options.seed ^ 0x484152) >>> 0).shuffle(hardSelected);

  // =========================================================================
  // Slot 3 (THIRD): medium — 24-30 clues, L3-L5, flag L
  // Sub-technique quota targets: LOCKED 50% (500) + NP 30% (300) + HP 20% (200)
  // =========================================================================
  const hpTarget = Math.round(targetPerTier * 0.2);
  const npTarget = Math.round(targetPerTier * 0.3);
  const lockedTarget = targetPerTier - hpTarget - npTarget;

  const hpCandidates = [
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxTech === 'HP'),
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxLevel >= 6),
  ];
  const medHp = await selectByBatchedDerivation(
    pool,
    'medium',
    hpCandidates,
    hpTarget,
    options.seed,
    usedSourceIds,
    { mediumTargetTech: 'HP' },
  );

  const npCandidates = [
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxTech === 'NP'),
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxLevel >= 5),
  ];
  const medNp = await selectByBatchedDerivation(
    pool,
    'medium',
    npCandidates,
    npTarget,
    options.seed,
    usedSourceIds,
    { mediumTargetTech: 'NP' },
  );

  const lockedCandidates = [
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxTech === 'LOCKED'),
    ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxLevel >= 4),
  ];
  const medLocked = await selectByBatchedDerivation(
    pool,
    'medium',
    lockedCandidates,
    lockedTarget,
    options.seed,
    usedSourceIds,
    { mediumTargetTech: 'LOCKED' },
  );

  const mediumSelected: SelectedPuzzleRecord[] = [...medHp, ...medNp, ...medLocked];

  // Proportional fallback if any medium sub-quota was short (primarily in --sample mode)
  if (mediumSelected.length < targetPerTier) {
    const shortMsg = `medium sub-quotas short (LOCKED=${medLocked.length}/${lockedTarget}, NP=${medNp.length}/${npTarget}, HP=${medHp.length}/${hpTarget}); backfilling from any L3-L5.`;
    warnings.push(shortMsg);
    const anyMedCandidates = [
      ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxLevel >= 3),
      ...shuffled.filter((r) => !usedSourceIds.has(r.source_id) && r.maxLevel < 3),
    ];
    const extra = await selectByBatchedDerivation(
      pool,
      'medium',
      anyMedCandidates,
      targetPerTier - mediumSelected.length,
      options.seed,
      usedSourceIds,
    );
    mediumSelected.push(...extra);
  }

  const mediumQuotaCounts = { LOCKED: 0, NP: 0, HP: 0 };
  for (const r of mediumSelected) {
    if (r.maxTech === 'LOCKED') mediumQuotaCounts.LOCKED++;
    else if (r.maxTech === 'NP') mediumQuotaCounts.NP++;
    else if (r.maxTech === 'HP') mediumQuotaCounts.HP++;
  }
  createRng((options.seed ^ 0x4d4544) >>> 0).shuffle(mediumSelected);

  // =========================================================================
  // Slot 4 (FOURTH): easy — 32-38 clues, L1-L2, flag L
  // Pre-fill uniform in [32, 36], NS share strictly <= 50% (rest HS_BOX/HS_LINE)
  // =========================================================================
  const maxNsCount = Math.floor(targetPerTier * 0.5);
  const easySelected: SelectedPuzzleRecord[] = [];
  let easyNsCount = 0;
  let easyHsCount = 0;

  // Pass A: Natural uniform [32, 36] pre-fill accepting both NS (capped at <= 50%) and HS
  const easyCandidates = shuffled.filter((r) => !usedSourceIds.has(r.source_id));
  let easyCursor = 0;

  while (easySelected.length < targetPerTier && easyCursor < easyCandidates.length) {
    const remaining = targetPerTier - easySelected.length;
    const nsFull = easyNsCount >= maxNsCount;
    const batchSize = Math.min(
      easyCandidates.length - easyCursor,
      Math.max(remaining * 2, 200),
    );
    const batch: Stage2Record[] = [];
    while (batch.length < batchSize && easyCursor < easyCandidates.length) {
      const rec = easyCandidates[easyCursor++]!;
      if (!usedSourceIds.has(rec.source_id)) {
        batch.push(rec);
      }
    }
    if (batch.length === 0) break;

    const chunkSize = Math.max(16, Math.ceil(batch.length / 16));
    const tasks: Stage3DeriveTask[] = chunkArray(batch, chunkSize).map((items) => ({
      kind: 'stage3_derive',
      tier: 'easy',
      seed: options.seed,
      deriveOptions: { easyMode: nsFull ? 'hs_only' : 'any' },
      items,
    }));
    const chunkResults = await pool.runBatch<Stage3DeriveTaskResult>(tasks);

    outer: for (const cr of chunkResults) {
      for (const item of cr.results) {
        if (item === null) continue;
        if (usedSourceIds.has(item.source_id)) continue;
        if (item.maxTech === 'NS') {
          if (easyNsCount >= maxNsCount) continue;
          easyNsCount++;
        } else {
          easyHsCount++;
        }
        usedSourceIds.add(item.source_id);
        easySelected.push(item);
        if (easySelected.length >= targetPerTier) break outer;
      }
    }
  }

  // If still short (e.g., tiny sample where Pass A didn't find enough HS), retry unused pool in hs_only
  if (easySelected.length < targetPerTier) {
    const remainingPool = shuffled.filter((r) => !usedSourceIds.has(r.source_id));
    const extraHs = await selectByBatchedDerivation(
      pool,
      'easy',
      remainingPool,
      targetPerTier - easySelected.length,
      options.seed,
      usedSourceIds,
      { easyMode: 'hs_only' },
    );
    for (const item of extraHs) {
      easyHsCount++;
      easySelected.push(item);
    }
  }

  createRng((options.seed ^ 0x454153) >>> 0).shuffle(easySelected);

  const selectedByTier: Record<DifficultyTier, SelectedPuzzleRecord[]> = {
    easy: easySelected,
    medium: mediumSelected,
    hard: hardSelected,
    clue17: clue17Selected,
  };

  // Validate counts & quotas strictly in full mode
  for (const tier of ['easy', 'medium', 'hard', 'clue17'] as const) {
    const count = selectedByTier[tier].length;
    if (count < targetPerTier) {
      const msg = `Tier "${tier}" produced ${count}/${targetPerTier} puzzles.`;
      if (!options.isSample) {
        throw new Error(`Stage 3 failed: ${msg}`);
      }
      warnings.push(`Sample mode: ${msg}`);
    }
  }
  if (!options.isSample) {
    if (
      mediumQuotaCounts.LOCKED !== lockedTarget ||
      mediumQuotaCounts.NP !== npTarget ||
      mediumQuotaCounts.HP !== hpTarget
    ) {
      throw new Error(
        `Stage 3 failed: medium quota mismatch got LOCKED=${mediumQuotaCounts.LOCKED}, NP=${mediumQuotaCounts.NP}, HP=${mediumQuotaCounts.HP} (expected ${lockedTarget}/${npTarget}/${hpTarget})`,
      );
    }
    if (easyNsCount > maxNsCount) {
      throw new Error(
        `Stage 3 failed: easy NS count ${easyNsCount} exceeds cap ${maxNsCount}`,
      );
    }
  }

  // Write provenance artifact
  mkdirSync(artifactsDir, { recursive: true });
  const allSelected = [
    ...easySelected,
    ...mediumSelected,
    ...hardSelected,
    ...clue17Selected,
  ];
  writeFileSync(
    join(artifactsDir, 'stage3_selected.jsonl'),
    allSelected.length > 0
      ? allSelected.map((r) => JSON.stringify(r)).join('\n') + '\n'
      : '',
    'utf8',
  );

  const stats: Stage3Stats = {
    inputCount: stage2Records.length,
    dedupedCount: deduped.length,
    removedNearDupCount,
    targetPerTier,
    seed: options.seed,
    elapsedMs: Math.round(performance.now() - start),
    clue17L6ToL10Count: c17L6ToL10.length,
    clue17L5Count,
    clue17L4Count,
    clue17L3FallbackCount,
    clue17GuessFallbackCount,
    hardFromL99Count,
    hardFromRawHighCount,
    mediumQuotaCounts,
    easyNsCount,
    easyHsCount,
    warnings,
    tierCounts: {
      easy: easySelected.length,
      medium: mediumSelected.length,
      hard: hardSelected.length,
      clue17: clue17Selected.length,
    },
  };

  return { selectedByTier, stats };
}
