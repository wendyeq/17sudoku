import { DIFFICULTY_TIERS } from '../../core/index.ts';
import { isValidDateKey } from '../packs/daily.ts';
import type { PlayerStats } from '../state/game-store.ts';

export const STREAK_MILESTONES = [3, 7, 17, 30, 100, 365] as const;
export const TOTAL_WIN_MILESTONES = [17, 170] as const;
export const MONTHLY_STAMP_TARGET = 17;

export interface BrandMilestoneCard {
  readonly id: 'wins17' | 'clue17' | 'streak17';
  readonly title: string;
  readonly detail: string;
  readonly achieved: boolean;
}

export interface MonthlyStampStatus {
  readonly year: number;
  readonly month: number; // 1..12
  readonly daysInMonth: number;
  readonly completedCount: number;
  readonly target: number;
  readonly achieved: boolean;
  readonly fullMonth: boolean;
}

export function getTotalWins(stats: PlayerStats): number {
  let total = 0;
  for (const tier of DIFFICULTY_TIERS) {
    total += stats.tiers[tier].completedCount;
  }
  return total;
}

export function isStreakMilestone(streak: number): boolean {
  return (STREAK_MILESTONES as readonly number[]).includes(streak);
}

export function isTotalWinMilestone(totalWins: number): boolean {
  return (TOTAL_WIN_MILESTONES as readonly number[]).includes(totalWins);
}

/**
 * Derives the three persistent 17-brand milestone progress cards shown in StatsDialog.
 * Purely derived from existing PlayerStats without adding persisted fields.
 */
export function getBrandMilestoneCards(stats: PlayerStats): readonly BrandMilestoneCard[] {
  const totalWins = getTotalWins(stats);
  const clue17Count = stats.tiers.clue17.completedCount;
  const bestStreak = stats.daily.bestStreak;

  return [
    {
      id: 'wins17',
      title: '17 局通关',
      detail: totalWins >= 17 ? `已达成 · ${totalWins} 局` : `进度 ${totalWins}/17`,
      achieved: totalWins >= 17,
    },
    {
      id: 'clue17',
      title: '首克 17 提示',
      detail: clue17Count >= 1 ? `已达成 · ${clue17Count} 局` : '尚未攻克',
      achieved: clue17Count >= 1,
    },
    {
      id: 'streak17',
      title: '连胜 17 天',
      detail: bestStreak >= 17 ? `已达成 · ${bestStreak} 天` : `最佳 ${bestStreak}/17`,
      achieved: bestStreak >= 17,
    },
  ];
}

/**
 * Computes monthly check-in count and 17-day / full-month stamp status for a given year & month (1..12).
 */
export function getMonthlyStampStatus(
  completedDates: readonly string[],
  year: number,
  month: number,
): MonthlyStampStatus {
  const daysInMonth = new Date(year, month, 0).getDate();
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const uniqueDays = new Set<string>();
  for (const dateKey of completedDates) {
    if (isValidDateKey(dateKey) && dateKey.startsWith(prefix)) {
      uniqueDays.add(dateKey);
    }
  }
  const completedCount = uniqueDays.size;
  return {
    year,
    month,
    daysInMonth,
    completedCount,
    target: MONTHLY_STAMP_TARGET,
    achieved: completedCount >= MONTHLY_STAMP_TARGET,
    fullMonth: completedCount >= daysInMonth,
  };
}
