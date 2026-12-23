import { TECHNIQUE_INFO } from '../../core/constants.ts';
import type { DiagonalTier } from '../../core/types.ts';
import { formatDailyIssueTag } from '../packs/daily.ts';
import {
  createEmptyTierStats,
  resolveGameVariant,
  type GameState,
  type PlayerStats,
} from '../state/board-state.ts';
import { TECHNIQUE_LABELS, TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from './format.ts';
import { getTotalWins, isStreakMilestone, isTotalWinMilestone } from './milestones.ts';

export type WinTier = 'standard' | 'highlight' | 'clue17';

export interface WinInsightChip {
  readonly tone: 'gold' | 'green';
  readonly text: string;
}

export interface WinContext {
  readonly isNewBest: boolean;
  readonly previousBestSec: number | null;
  readonly previousAvgSec: number | null;
  readonly originCell: number | null;
  readonly previousStreak: number;
  readonly isFirstDailyWinToday: boolean;
  readonly isFirstClue17Win: boolean;
  readonly previousTotalWins?: number;
  readonly isNewlySolvedClue17?: boolean;
  readonly solvedClue17Count?: number;
  readonly totalClue17Count?: number;
}

export interface WinSummary {
  readonly tier: WinTier;
  readonly headline: string;
  readonly subtitle: string;
  readonly nextLabel: string;
  readonly chips: readonly WinInsightChip[];
  readonly streakFlip: { readonly from: number; readonly to: number } | null;
}

export function findWinOriginCell(game: GameState): number | null {
  const prevSnap = game.undoStack[game.undoStack.length - 1];
  if (prevSnap) {
    for (let i = 0; i < game.grid.length; i++) {
      if (prevSnap.grid[i] === 0 && game.grid[i] !== 0) {
        return i;
      }
    }
  }
  return game.selectedCell;
}

function formatDeltaSeconds(diffSec: number): string {
  if (diffSec < 60) {
    return `${diffSec} 秒`;
  }
  return formatDuration(diffSec);
}

export function buildWinSummary(
  game: GameState,
  stats: PlayerStats,
  ctx: Pick<
    WinContext,
    | 'isNewBest'
    | 'previousBestSec'
    | 'previousAvgSec'
    | 'previousStreak'
    | 'isFirstDailyWinToday'
    | 'isFirstClue17Win'
    | 'previousTotalWins'
    | 'isNewlySolvedClue17'
    | 'solvedClue17Count'
    | 'totalClue17Count'
  >,
): WinSummary {
  const isDiagonal = resolveGameVariant(game) === 'diagonal';
  const isDaily = !isDiagonal && game.source.kind === 'daily';
  const isClue17 = !isDiagonal && game.source.tier === 'clue17';
  const tierLabel = TIER_LABELS[game.source.tier].zh;
  const diagTier: DiagonalTier =
    game.source.tier === 'medium' || game.source.tier === 'hard'
      ? game.source.tier
      : 'easy';
  const tierStats = isDiagonal
    ? (stats.diagonal?.[diagTier] ?? createEmptyTierStats())
    : stats.tiers[game.source.tier];
  const isCleanSolve = game.mistakes === 0 && game.hintsUsed === 0;
  const totalWins = getTotalWins(stats);

  const techMeta = TECHNIQUE_INFO[game.entry.maxTech];
  const techLocale = TECHNIQUE_LABELS[game.entry.maxTech];
  const techTag =
    techMeta.level === 99 ? `G ${techLocale.zh}` : `L${techMeta.level} ${techLocale.zh}`;

  const streakFlip =
    isDaily &&
    ctx.isFirstDailyWinToday &&
    stats.daily.currentStreak > ctx.previousStreak
      ? { from: ctx.previousStreak, to: stats.daily.currentStreak }
      : null;

  const hitStreakMilestone = streakFlip !== null && isStreakMilestone(streakFlip.to);
  const totalWinsIncreased = isDiagonal
    ? false
    : ctx.previousTotalWins !== undefined
      ? totalWins > ctx.previousTotalWins
      : isDaily
        ? ctx.isFirstDailyWinToday
        : true;
  const hitTotalWinMilestone =
    totalWinsIncreased && isTotalWinMilestone(totalWins) && tierStats.completedCount > 0;

  // 1. Determine celebration tier
  let tier: WinTier = 'standard';
  if (isClue17) {
    tier = 'clue17';
  } else if (
    isDaily ||
    ctx.isNewBest ||
    isCleanSolve ||
    game.source.tier === 'hard' ||
    hitStreakMilestone ||
    hitTotalWinMilestone
  ) {
    tier = 'highlight';
  }

  // 2. Determine headline without letting isNewBest erase Daily or 17-Clue identity
  let headline: string;
  if (isClue17) {
    if (ctx.isFirstClue17Win) {
      headline = '首次攻克 17 提示！';
    } else if (isDaily) {
      headline = '今日 17 提示打卡！';
    } else {
      headline = '攻克 17 提示！';
    }
  } else if (isDaily) {
    headline = '今日打卡完成！';
  } else if (ctx.isNewBest) {
    headline = '刷新最快纪录！';
  } else if (isCleanSolve) {
    headline = '完美手推！';
  } else {
    headline = isDiagonal ? `对角线${tierLabel}通关！` : `${tierLabel}通关！`;
  }

  // 3. Subtitle with daily issue number
  const subtitle = isDiagonal
    ? `对角线 · ${tierLabel} #${game.source.puzzleIndex + 1} · 最高逻辑 ${techTag}`
    : game.source.kind === 'daily'
      ? `${formatDailyIssueTag(game.source.dateKey)} · ${tierLabel} · 最高逻辑 ${techTag}`
      : `${tierLabel} #${game.source.puzzleIndex + 1} · 最高逻辑 ${techTag}`;

  const nextLabel = isDaily ? `开始${tierLabel}新局` : '下一题';

  // 4. Simultaneous multi-achievement chips (no mutual exclusion dropping clean solve on daily)
  const chips: WinInsightChip[] = [];

  if (ctx.isFirstClue17Win) {
    chips.push({
      tone: 'gold',
      text: '17 提示征服者',
    });
  } else if (
    isClue17 &&
    ctx.isNewlySolvedClue17 &&
    typeof ctx.solvedClue17Count === 'number' &&
    ctx.solvedClue17Count > 0
  ) {
    chips.push({
      tone: 'gold',
      text: `殿堂收录 · ${ctx.solvedClue17Count}/${ctx.totalClue17Count ?? 1000}`,
    });
  }

  if (hitStreakMilestone && streakFlip) {
    chips.push({
      tone: 'gold',
      text: `连胜 ${streakFlip.to} 天里程碑`,
    });
  }

  if (hitTotalWinMilestone) {
    chips.push({
      tone: 'gold',
      text: `累计 ${totalWins} 胜里程碑`,
    });
  }

  if (ctx.isNewBest) {
    if (ctx.previousBestSec !== null && ctx.previousBestSec > game.elapsedSec) {
      chips.push({
        tone: 'gold',
        text: `新纪录 · 快 ${formatDeltaSeconds(ctx.previousBestSec - game.elapsedSec)}`,
      });
    } else {
      chips.push({
        tone: 'gold',
        text: isDaily ? `${tierLabel}最快纪录` : '本难度最快纪录',
      });
    }
  } else if (
    !isDaily &&
    ctx.previousAvgSec !== null &&
    ctx.previousAvgSec - game.elapsedSec >= 5
  ) {
    chips.push({
      tone: 'gold',
      text: `比本难度平均快 ${formatDeltaSeconds(ctx.previousAvgSec - game.elapsedSec)}`,
    });
  }

  if (isCleanSolve) {
    chips.push({
      tone: 'green',
      text: '零失误 · 无提示',
    });
  }

  if (chips.length === 0 && tierStats.completedCount > 0) {
    chips.push({
      tone: 'green',
      text: isDiagonal
        ? `对角线${tierLabel}第 ${tierStats.completedCount} 胜`
        : `${tierLabel}第 ${tierStats.completedCount} 胜`,
    });
  }

  return {
    tier,
    headline,
    subtitle,
    nextLabel,
    chips,
    streakFlip,
  };
}
