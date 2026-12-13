import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DIFFICULTY_TIERS,
  TECHNIQUE_INFO,
  TECHNIQUE_ORDER,
} from '../core/index.ts';
import type {
  Stage1Stats,
  Stage2Stats,
  Stage3Stats,
  Stage4Stats,
} from './types.ts';

function pct(part: number, total: number): string {
  if (total === 0) return '0.00%';
  return `${((part / total) * 100).toFixed(2)}%`;
}

function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

export function renderDistributionReport(params: {
  readonly inputPath: string;
  readonly seed: number;
  readonly sample?: number;
  readonly stage1: Stage1Stats;
  readonly stage2: Stage2Stats;
  readonly stage3?: Stage3Stats;
  readonly stage4?: Stage4Stats;
}): string {
  const { inputPath, seed, sample, stage1, stage2, stage3, stage4 } = params;
  const lines: string[] = [];

  lines.push('# 17-Clue Sudoku Offline Pipeline Distribution Report');
  lines.push('');
  lines.push(`- **Input**: \`${inputPath}\``);
  lines.push(`- **Mode**: ${sample !== undefined ? `Sample (${sample} lines)` : 'Full Dataset'}`);
  lines.push(`- **Seed**: \`${seed}\``);
  lines.push(`- **Generated At**: ${new Date().toISOString()}`);
  lines.push('');

  // Stage 1
  lines.push('## Stage 1 — Format & Uniqueness Validation');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | ---: |');
  lines.push(`| Total Input Lines | ${stage1.totalLines.toLocaleString()} |`);
  lines.push(`| Valid Unique Solutions (limit=2) | ${stage1.validCount.toLocaleString()} (${pct(stage1.validCount, stage1.totalLines)}) |`);
  lines.push(`| Invalid Format / Initial Conflict | ${stage1.invalidFormatCount.toLocaleString()} |`);
  lines.push(`| No Solution | ${stage1.noSolutionCount.toLocaleString()} |`);
  lines.push(`| Multiple Solutions | ${stage1.multipleSolutionCount.toLocaleString()} |`);
  lines.push(`| Elapsed | ${stage1.elapsedMs} ms |`);
  lines.push('');

  // Stage 2
  lines.push('## Stage 2 — Human Technique Rating Distribution (Raw 17-Clue Pool)');
  lines.push('');
  lines.push(
    `- **Total Rated**: ${stage2.totalRated.toLocaleString()} | **Logical (L1–L10)**: ${stage2.logicalCount.toLocaleString()} (${pct(stage2.logicalCount, stage2.totalRated)}) | **Requires Guess (L99 / G)**: ${stage2.guessCount.toLocaleString()} (${pct(stage2.guessCount, stage2.totalRated)}) | **Elapsed**: ${stage2.elapsedMs} ms`,
  );
  lines.push('');
  lines.push('| Level | Code | Technique | Weight | Count | Share | Score Min | Median | P90 | Max | Total Steps Across Pool |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const code of TECHNIQUE_ORDER) {
    const info = TECHNIQUE_INFO[code];
    const row = stage2.byTech[code];
    const totalSteps = stage2.totalTechniqueSteps[code];
    lines.push(
      `| L${info.level} | \`${code}\` | ${info.name} | ${info.weight} | ${row.count.toLocaleString()} | ${pct(row.count, stage2.totalRated)} | ${row.minScore} | ${row.medianScore} | ${row.p90Score} | ${row.maxScore} | ${totalSteps.toLocaleString()} |`,
    );
  }
  lines.push('');

  // Stage 3
  if (stage3) {
    lines.push('## Stage 3 — Deduplication, Global Slotting & Targeted Derivation');
    lines.push('');
    lines.push('| Metric | Value |');
    lines.push('| --- | ---: |');
    lines.push(`| Input Rated Pool | ${stage3.inputCount.toLocaleString()} |`);
    lines.push(`| Removed Near-Duplicates (±50 window, overlap >= 14) | ${stage3.removedNearDupCount.toLocaleString()} (${pct(stage3.removedNearDupCount, stage3.inputCount)}) |`);
    lines.push(`| Deduplicated Pool | ${stage3.dedupedCount.toLocaleString()} |`);
    lines.push(`| Target Per Tier | ${stage3.targetPerTier.toLocaleString()} |`);
    lines.push(`| Clue17 (17 clues): L6–L10 / L5 / L4 / L3 / G | ${stage3.clue17L6ToL10Count} / ${stage3.clue17L5Count} / ${stage3.clue17L4Count} / ${stage3.clue17L3FallbackCount} / ${stage3.clue17GuessFallbackCount} |`);
    lines.push(`| Hard (19–23 clues): Derived from Raw L6–L10 / L99 | ${stage3.hardFromRawHighCount} / ${stage3.hardFromL99Count} |`);
    lines.push(`| Medium (24–30 clues): LOCKED / NP / HP | ${stage3.mediumQuotaCounts.LOCKED} / ${stage3.mediumQuotaCounts.NP} / ${stage3.mediumQuotaCounts.HP} |`);
    lines.push(`| Easy (32–38 clues): NS / HS (NS Share) | ${stage3.easyNsCount} / ${stage3.easyHsCount} (${pct(stage3.easyNsCount, stage3.tierCounts.easy)}) |`);
    lines.push(`| Elapsed | ${stage3.elapsedMs} ms |`);
    lines.push('');

    if (stage3.warnings.length > 0) {
      lines.push('### Warnings');
      lines.push('');
      for (const w of stage3.warnings) {
        lines.push(`- **WARNING**: ${w}`);
      }
      lines.push('');
    }
  }

  // Stage 4
  if (stage4) {
    lines.push('## Stage 4 — Pack Export & Decode Round-Trip Verification');
    lines.push('');
    lines.push(
      `- **Overall Verification**: ${stage4.allPassed ? 'PASS' : 'FAIL'} | **Total Exported**: ${stage4.totalExported.toLocaleString()} | **Unique source_id**: ${stage4.uniqueSourceIds.toLocaleString()} (duplicates: ${stage4.duplicateSourceIds}) | **Global Duplicate Puzzles**: ${stage4.globalDuplicatePuzzles} | **Elapsed**: ${stage4.elapsedMs} ms`,
    );
    lines.push('');
    lines.push('| Tier | File | Count | Size | <= 100 KB | SHA-256 | Clues | Score Range | L / G | Max Overlap | Near-Dup | Unique / Round-Trip / Range |');
    lines.push('| --- | --- | ---: | ---: | :---: | :---: | --- | --- | --- | ---: | ---: | :---: |');
    for (const tier of DIFFICULTY_TIERS) {
      const v = stage4.tiers[tier];
      const checks =
        v.uniqueSolutionsPassed && v.ratingRoundTripPassed && v.rangeChecksPassed
          ? 'PASS'
          : 'FAIL';
      lines.push(
        `| \`${tier}\` | \`${v.file}\` | ${v.count} | ${kb(v.bytes)} (${v.bytes} B) | ${v.withinSizeLimit ? 'PASS' : 'FAIL'} | ${v.sha256Passed ? `\`${v.sha256.slice(0, 12)}…\`` : 'FAIL'} | ${v.clueMin}–${v.clueMax} | ${v.scoreMin}–${v.scoreMax} | ${v.logicalCount} / ${v.guessCount} | ${v.maxPairOverlap} | ${v.nearDupPairs} | ${checks} |`,
      );
    }
    lines.push('');

    // Per-tier technique sub-distribution table
    lines.push('### Per-Tier Technique Sub-Distribution');
    lines.push('');
    lines.push('| Tier | `NS` | `HS_BOX` | `HS_LINE` | `LOCKED` | `NP` | `HP` | `NT` | `HT` | `XW` | `XYW` | `SF` | `GUESS` |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const tier of DIFFICULTY_TIERS) {
      const v = stage4.tiers[tier];
      const cells = TECHNIQUE_ORDER.map((code) => {
        const c = v.techDistribution[code];
        return c > 0 ? `${c} (${pct(c, v.count)})` : '0';
      });
      lines.push(`| \`${tier}\` | ${cells.join(' | ')} |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function writeDistributionReport(
  artifactsDir: string,
  params: Parameters<typeof renderDistributionReport>[0],
): string {
  const content = renderDistributionReport(params);
  const reportPath = join(artifactsDir, 'distribution_report.md');
  writeFileSync(reportPath, content, 'utf8');
  return reportPath;
}
