import type {
  ContradictionChain,
  Digit,
  DrillEndgame,
  DrillLevel,
} from '../../core/types.ts';
import { getLocalDateKey, isValidDateKey } from '../packs/daily.ts';
import type { InputMode } from './board-state.ts';

export const DRILL_LEVELS: readonly DrillLevel[] = ['short', 'medium', 'clue17'];

export interface DrillLevelMeta {
  readonly zh: string;
  readonly shortZh: string;
  readonly subZh: string;
  readonly packTier: 'hard' | 'clue17';
}

export const DRILL_LEVEL_META: Readonly<Record<DrillLevel, DrillLevelMeta>> = {
  short: {
    zh: '入门短链',
    shortZh: '短链 2–3步',
    subZh: '2–3 步反证 · 全候选 + 双值格高亮',
    packTier: 'hard',
  },
  medium: {
    zh: '进阶短链',
    shortZh: '进阶 4–5步',
    subZh: '4–5 步反证 · 全候选心算',
    packTier: 'hard',
  },
  clue17: {
    zh: '极限 17',
    shortZh: '极限 17',
    subZh: '17 提示卡点 · 仅标双值格',
    packTier: 'clue17',
  },
};

export interface DrillStats {
  readonly todayDateKey: string;
  readonly todaySolved: number;
  readonly totalSolved: number;
  readonly firstTrySolved: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly cursors: Readonly<Record<DrillLevel, number>>;
}

export interface DrillState {
  readonly level: DrillLevel;
  readonly puzzleIndex: number;
  readonly endgame: DrillEndgame;
  readonly grid: Uint8Array;
  readonly notes: Uint16Array;
  readonly selectedCell: number | null;
  readonly activeDigit: Digit | null;
  readonly inputMode: InputMode;
  readonly notesMode: boolean;
  readonly highlightBivalue: boolean;
  readonly scratchMode: boolean;
  readonly scratchGrid: Uint8Array;
  readonly scratchOrder: readonly number[];
  readonly status: 'playing' | 'solved';
  readonly attempts: number;
  readonly wrongCell: number | null;
  readonly wrongMessage: string | null;
  readonly guideMessage: string | null;
  readonly activeChain: ContradictionChain | null;
  readonly chainStepIndex: number;
  readonly usedHint: boolean;
  readonly solvedCell: number | null;
  readonly solvedDigit: Digit | null;
  readonly statsRecorded: boolean;
}

export function createEmptyDrillStats(todayDateKey: string = getLocalDateKey()): DrillStats {
  return {
    todayDateKey,
    todaySolved: 0,
    totalSolved: 0,
    firstTrySolved: 0,
    currentStreak: 0,
    bestStreak: 0,
    cursors: {
      short: 0,
      medium: 0,
      clue17: 0,
    },
  };
}

function toNonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

export function normalizeDrillStats(
  raw: unknown,
  todayDateKey: string = getLocalDateKey(),
): DrillStats {
  const safeToday = isValidDateKey(todayDateKey) ? todayDateKey : getLocalDateKey();
  const base = createEmptyDrillStats(safeToday);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const obj = raw as Partial<DrillStats>;
  const totalSolved = toNonNegInt(obj.totalSolved);
  const firstTrySolved = Math.min(toNonNegInt(obj.firstTrySolved), totalSolved);
  const storedDate = isValidDateKey(obj.todayDateKey) ? obj.todayDateKey : safeToday;
  const todaySolved = storedDate === safeToday ? toNonNegInt(obj.todaySolved) : 0;
  const currentStreak = toNonNegInt(obj.currentStreak);
  const bestStreak = Math.max(toNonNegInt(obj.bestStreak), currentStreak);

  const rawCursors =
    obj.cursors && typeof obj.cursors === 'object'
      ? (obj.cursors as Partial<Record<DrillLevel, unknown>>)
      : {};

  return {
    todayDateKey: safeToday,
    todaySolved,
    totalSolved,
    firstTrySolved,
    currentStreak,
    bestStreak,
    cursors: {
      short: toNonNegInt(rawCursors.short),
      medium: toNonNegInt(rawCursors.medium),
      clue17: toNonNegInt(rawCursors.clue17),
    },
  };
}
