import { describe, expect, it } from 'vitest';
import type { PackEntry } from '../src/core/types.ts';
import {
  createEmptyPlayerStats,
  createGameState,
  type GameState,
  type PlayerStats,
} from '../src/web/state/game-store.ts';
import {
  getBrandMilestoneCards,
  getMonthlyStampStatus,
  getTotalWins,
} from '../src/web/utils/milestones.ts';
import { PAUSE_TIPS, pickNextPauseTip } from '../src/web/utils/pause-tips.ts';
import { buildWinSummary, type WinContext } from '../src/web/utils/win-summary.ts';

const ENTRY: PackEntry = {
  puzzle:
    '530070000600195000098000060800060003400803001700020006060000280000419005000080079',
  maxTech: 'XW',
  score: 80,
  flag: 'L',
};

function makeWonGame(
  overrides: Partial<GameState> & { source?: GameState['source'] } = {},
): GameState {
  const base = createGameState(
    ENTRY,
    overrides.source ?? { kind: 'pack', tier: 'medium', puzzleIndex: 17 },
  );
  return {
    ...base,
    status: 'won',
    elapsedSec: 402,
    mistakes: 1,
    hintsUsed: 1,
    ...overrides,
  };
}

function makeStats(overrides?: Partial<PlayerStats>): PlayerStats {
  const base = createEmptyPlayerStats();
  return {
    ...base,
    ...overrides,
  };
}

const BASE_CTX: WinContext = {
  isNewBest: false,
  previousBestSec: null,
  previousAvgSec: null,
  originCell: 40,
  previousStreak: 0,
  isFirstDailyWinToday: false,
  isFirstClue17Win: false,
  previousTotalWins: 5,
};

describe('win-summary tiered celebration & simultaneous chips', () => {
  it('classifies standard easy/medium win without new best or clean solve', () => {
    const game = makeWonGame({ mistakes: 1, hintsUsed: 1 });
    const stats = makeStats({
      tiers: {
        ...createEmptyPlayerStats().tiers,
        medium: {
          completedCount: 6,
          bestTimeSec: 300,
          totalTimeSec: 2400,
          mistakeFreeCount: 2,
          noHintCount: 3,
        },
      },
    });
    const summary = buildWinSummary(game, stats, BASE_CTX);
    expect(summary.tier).toBe('standard');
    expect(summary.headline).toBe('进阶通关！');
    expect(summary.chips).toEqual([{ tone: 'green', text: '进阶第 6 胜' }]);
    expect(summary.streakFlip).toBeNull();
  });

  it('preserves daily headline and shows both new best and clean-solve chips simultaneously', () => {
    const game = makeWonGame({
      source: { kind: 'daily', tier: 'hard', puzzleIndex: 5, dateKey: '2026-12-13' },
      elapsedSec: 499,
      mistakes: 0,
      hintsUsed: 0,
    });
    const stats = makeStats({
      daily: {
        completedDates: ['2026-12-12', '2026-12-13'],
        currentStreak: 12,
        bestStreak: 12,
        totalCompleted: 12,
      },
    });
    const summary = buildWinSummary(game, stats, {
      ...BASE_CTX,
      isNewBest: true,
      previousBestSec: 513,
      previousStreak: 11,
      isFirstDailyWinToday: true,
    });

    expect(summary.tier).toBe('highlight');
    expect(summary.headline).toBe('今日打卡完成！');
    expect(summary.subtitle).toContain('每日 #13 · 困难');
    expect(summary.streakFlip).toEqual({ from: 11, to: 12 });
    expect(summary.chips).toEqual([
      { tone: 'gold', text: '新纪录 · 快 14 秒' },
      { tone: 'green', text: '零失误 · 无提示' },
    ]);
  });

  it('does not trigger streakFlip when replaying an already completed daily challenge', () => {
    const game = makeWonGame({
      source: { kind: 'daily', tier: 'hard', puzzleIndex: 5, dateKey: '2026-12-13' },
      mistakes: 0,
      hintsUsed: 0,
    });
    const stats = makeStats({
      daily: {
        completedDates: ['2026-12-13'],
        currentStreak: 12,
        bestStreak: 12,
        totalCompleted: 12,
      },
    });
    const summary = buildWinSummary(game, stats, {
      ...BASE_CTX,
      previousStreak: 12,
      isFirstDailyWinToday: false,
    });
    expect(summary.streakFlip).toBeNull();
  });

  it('awards clue17 hall-of-fame tier, first-clear title, and conqueror chip', () => {
    const game = makeWonGame({
      source: { kind: 'pack', tier: 'clue17', puzzleIndex: 3 },
      mistakes: 0,
      hintsUsed: 0,
      elapsedSec: 845,
    });
    const stats = makeStats({
      tiers: {
        ...createEmptyPlayerStats().tiers,
        clue17: {
          completedCount: 1,
          bestTimeSec: 845,
          totalTimeSec: 845,
          mistakeFreeCount: 1,
          noHintCount: 1,
        },
      },
    });
    const summary = buildWinSummary(game, stats, {
      ...BASE_CTX,
      isNewBest: true,
      previousBestSec: null,
      isFirstClue17Win: true,
      previousTotalWins: 0,
    });

    expect(summary.tier).toBe('clue17');
    expect(summary.headline).toBe('首次攻克 17 提示！');
    expect(summary.chips.map((c) => c.text)).toContain('17 提示征服者');
    expect(summary.chips.map((c) => c.text)).toContain('零失误 · 无提示');
  });

  it('shows hall-of-fame progress chip only when conquering a new 17-clue puzzle after first win', () => {
    const game = makeWonGame({
      source: { kind: 'pack', tier: 'clue17', puzzleIndex: 22 },
      mistakes: 1,
      hintsUsed: 0,
      elapsedSec: 700,
    });
    const stats = makeStats({
      tiers: {
        ...createEmptyPlayerStats().tiers,
        clue17: {
          completedCount: 5,
          bestTimeSec: 500,
          totalTimeSec: 3200,
          mistakeFreeCount: 2,
          noHintCount: 4,
        },
      },
    });

    const newlySolved = buildWinSummary(game, stats, {
      ...BASE_CTX,
      isNewlySolvedClue17: true,
      solvedClue17Count: 4,
      totalClue17Count: 1000,
    });
    expect(newlySolved.chips.map((c) => c.text)).toContain('殿堂收录 · 4/1000');

    const replaySolved = buildWinSummary(game, stats, {
      ...BASE_CTX,
      isNewlySolvedClue17: false,
      solvedClue17Count: 4,
      totalClue17Count: 1000,
    });
    expect(replaySolved.chips.map((c) => c.text)).not.toContain('殿堂收录 · 4/1000');
  });

  it('emits gold milestone chips on 17th total win and 17-day streak', () => {
    const game = makeWonGame({
      source: { kind: 'daily', tier: 'easy', puzzleIndex: 2, dateKey: '2026-12-17' },
      mistakes: 1,
      hintsUsed: 0,
    });
    const stats = makeStats({
      tiers: {
        ...createEmptyPlayerStats().tiers,
        easy: {
          completedCount: 17,
          bestTimeSec: 200,
          totalTimeSec: 3400,
          mistakeFreeCount: 10,
          noHintCount: 15,
        },
      },
      daily: {
        completedDates: ['2026-12-17'],
        currentStreak: 17,
        bestStreak: 17,
        totalCompleted: 17,
      },
    });
    const summary = buildWinSummary(game, stats, {
      ...BASE_CTX,
      previousStreak: 16,
      isFirstDailyWinToday: true,
      previousTotalWins: 16,
    });
    expect(summary.chips.map((c) => c.text)).toContain('连胜 17 天里程碑');
    expect(summary.chips.map((c) => c.text)).toContain('累计 17 胜里程碑');
  });
});

describe('milestones & monthly stamp', () => {
  it('computes 17-day monthly stamp and full-month upgrade accurately', () => {
    const dates16 = Array.from({ length: 16 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
    const s16 = getMonthlyStampStatus(dates16, 2026, 12);
    expect(s16.completedCount).toBe(16);
    expect(s16.achieved).toBe(false);
    expect(s16.fullMonth).toBe(false);

    const dates17 = [...dates16, '2026-12-17'];
    const s17 = getMonthlyStampStatus(dates17, 2026, 12);
    expect(s17.achieved).toBe(true);
    expect(s17.fullMonth).toBe(false);

    const datesFeb = Array.from({ length: 28 }, (_, i) => `2026-02-${String(i + 1).padStart(2, '0')}`);
    const sFeb = getMonthlyStampStatus(datesFeb, 2026, 2);
    expect(sFeb.daysInMonth).toBe(28);
    expect(sFeb.achieved).toBe(true);
    expect(sFeb.fullMonth).toBe(true);

    // Ignores malformed or impossible calendar dates
    const sMalformed = getMonthlyStampStatus(
      ['2026-02-01', '2026-02-30', '2026-02-99', '2026-02-abc', '2026-02-01'],
      2026,
      2,
    );
    expect(sMalformed.completedCount).toBe(1);
  });

  it('derives the three 17-brand milestone progress cards from existing stats', () => {
    const stats = makeStats({
      tiers: {
        ...createEmptyPlayerStats().tiers,
        easy: {
          completedCount: 15,
          bestTimeSec: 120,
          totalTimeSec: 2000,
          mistakeFreeCount: 10,
          noHintCount: 12,
        },
        clue17: {
          completedCount: 2,
          bestTimeSec: 600,
          totalTimeSec: 1300,
          mistakeFreeCount: 1,
          noHintCount: 1,
        },
      },
      daily: {
        completedDates: [],
        currentStreak: 5,
        bestStreak: 12,
        totalCompleted: 12,
      },
    });
    expect(getTotalWins(stats)).toBe(17);
    const cards = getBrandMilestoneCards(stats);
    expect(cards[0]).toMatchObject({ id: 'wins17', achieved: true });
    expect(cards[1]).toMatchObject({ id: 'clue17', achieved: true, detail: '已达成 · 2 局' });
    expect(cards[2]).toMatchObject({ id: 'streak17', achieved: false, detail: '最佳 12/17' });

    const cardsWithSolved = getBrandMilestoneCards(stats, {
      clue17SolvedCount: 23,
      clue17TotalCount: 1000,
    });
    expect(cardsWithSolved[1]).toMatchObject({
      id: 'clue17',
      achieved: true,
      detail: '已攻克 23/1000',
    });
  });
});

describe('pause-tips', () => {
  it('contains curated 17 stories and L3-L10 tips and never repeats the previous tip', () => {
    expect(PAUSE_TIPS.length).toBeGreaterThanOrEqual(12);
    for (const tip of PAUSE_TIPS) {
      const next = pickNextPauseTip(tip.id, () => 0);
      expect(next.id).not.toBe(tip.id);
    }
  });
});
