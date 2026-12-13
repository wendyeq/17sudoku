import { TECHNIQUE_INFO } from '../../core/index.ts';
import type { GameState, PlayerStats } from '../state/game-store.ts';
import { TECHNIQUE_LABELS, TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from './format.ts';

export interface WinInsightChip {
  readonly tone: 'gold' | 'green';
  readonly text: string;
}

export interface WinContext {
  readonly isNewBest: boolean;
  readonly previousBestSec: number | null;
  readonly previousAvgSec: number | null;
  readonly originCell: number | null;
}

export interface WinSummary {
  readonly headline: string;
  readonly subtitle: string;
  readonly nextLabel: string;
  readonly chips: readonly WinInsightChip[];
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

export function buildWinSummary(
  game: GameState,
  stats: PlayerStats,
  ctx: Pick<WinContext, 'isNewBest' | 'previousBestSec' | 'previousAvgSec'>,
): WinSummary {
  const isDaily = game.source.kind === 'daily';
  const tierLabel = TIER_LABELS[game.source.tier].zh;
  const tierStats = stats.tiers[game.source.tier];
  const isCleanSolve = game.mistakes === 0 && game.hintsUsed === 0;

  const techMeta = TECHNIQUE_INFO[game.entry.maxTech];
  const techLocale = TECHNIQUE_LABELS[game.entry.maxTech];
  const techTag = techMeta.level === 99 ? `G ${techLocale.zh}` : `L${techMeta.level} ${techLocale.zh}`;

  let headline = '恭喜通关！';
  if (ctx.isNewBest) {
    headline = '刷新最快纪录！';
  } else if (isDaily) {
    headline = '今日打卡完成！';
  } else if (game.source.tier === 'clue17') {
    headline = '攻克 17 提示！';
  } else if (isCleanSolve) {
    headline = '完美手推！';
  }

  const subtitle = isDaily
    ? `每日挑战 · 最高逻辑 ${techTag}`
    : `${tierLabel} #${game.source.puzzleIndex + 1} · 最高逻辑 ${techTag}`;

  const nextLabel = isDaily ? `开始${tierLabel}新局` : '下一题';

  const chips: WinInsightChip[] = [];

  if (isDaily) {
    chips.push({
      tone: 'gold',
      text: `当前连胜 ${stats.daily.currentStreak} 天`,
    });
    if (ctx.isNewBest && ctx.previousBestSec !== null && ctx.previousBestSec > game.elapsedSec) {
      chips.push({
        tone: 'green',
        text: `突破${tierLabel}原纪录 ${formatDuration(ctx.previousBestSec)}`,
      });
    } else {
      chips.push({
        tone: 'green',
        text: `历史最佳 ${stats.daily.bestStreak} 天`,
      });
    }
  } else {
    let usedCleanChip = false;
    if (ctx.isNewBest && ctx.previousBestSec !== null && ctx.previousBestSec > game.elapsedSec) {
      chips.push({
        tone: 'gold',
        text: `突破原纪录 ${formatDuration(ctx.previousBestSec)}`,
      });
    } else if (ctx.previousAvgSec !== null && ctx.previousAvgSec - game.elapsedSec >= 5) {
      chips.push({
        tone: 'gold',
        text: `比本难度平均快 ${formatDuration(ctx.previousAvgSec - game.elapsedSec)}`,
      });
    } else if (isCleanSolve) {
      chips.push({
        tone: 'gold',
        text: '零失误 · 无提示',
      });
      usedCleanChip = true;
    } else if (ctx.isNewBest) {
      chips.push({
        tone: 'gold',
        text: '本难度最快纪录',
      });
    }

    if (ctx.isNewBest && isCleanSolve && !usedCleanChip) {
      chips.push({
        tone: 'green',
        text: '零失误 · 无提示',
      });
    } else if (tierStats.completedCount > 0) {
      chips.push({
        tone: 'green',
        text: `${tierLabel}第 ${tierStats.completedCount} 胜`,
      });
    } else if (isCleanSolve && !usedCleanChip) {
      chips.push({
        tone: 'green',
        text: '零失误 · 无提示',
      });
    }
  }

  return {
    headline,
    subtitle,
    nextLabel,
    chips,
  };
}
