import {
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  PEERS,
  POPCOUNT_512,
  cellLabel,
  extractDrillEndgame,
  findBoardConflicts,
  findContradictionChainForCell,
} from '../../core/index.ts';
import type {
  ContradictionChain,
  Digit,
  DrillEndgame,
  DrillLevel,
  PackEntry,
} from '../../core/types.ts';
import { getLocalDateKey, isValidDateKey } from '../packs/daily.ts';
import { computeLegalCandidates, hasAnyNotes, type InputMode } from './game-store.ts';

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

function buildInitialDrillNotes(endgame: DrillEndgame, level: DrillLevel): Uint16Array {
  if (level === 'clue17') {
    const notes = new Uint16Array(GRID_SIZE);
    for (const cell of endgame.bivalueCells) {
      notes[cell] = endgame.candidates[cell]!;
    }
    return notes;
  }
  return new Uint16Array(endgame.candidates);
}

function clearPeerNotes(notes: Uint16Array, cell: number, digit: Digit): void {
  const clearBit = ~DIGIT_BIT[digit]!;
  const peers = PEERS[cell]!;
  for (let k = 0; k < 20; k++) {
    notes[peers[k]!]! &= clearBit;
  }
}

export function createDrillState(
  endgame: DrillEndgame,
  level: DrillLevel,
  puzzleIndex: number,
  inputMode: InputMode = 'cell-first',
): DrillState {
  return {
    level,
    puzzleIndex,
    endgame,
    grid: new Uint8Array(endgame.grid),
    notes: buildInitialDrillNotes(endgame, level),
    selectedCell: null,
    activeDigit: null,
    inputMode,
    notesMode: false,
    highlightBivalue: level === 'short',
    scratchMode: false,
    scratchGrid: new Uint8Array(GRID_SIZE),
    scratchOrder: [],
    status: 'playing',
    attempts: 0,
    wrongCell: null,
    wrongMessage: null,
    guideMessage: null,
    activeChain: null,
    chainStepIndex: 0,
    usedHint: false,
    solvedCell: null,
    solvedDigit: null,
    statsRecorded: false,
  };
}

export interface PickDrillResult {
  readonly endgame: DrillEndgame;
  readonly puzzleIndex: number;
  readonly nextCursor: number;
}

/**
 * Scans `entries` cyclically from `startCursor` to extract the next qualifying drill endgame.
 */
export function pickNextDrillEndgame(
  entries: readonly PackEntry[],
  level: DrillLevel,
  startCursor: number,
): PickDrillResult | null {
  const total = entries.length;
  if (total === 0) return null;

  const base = ((Math.floor(startCursor) % total) + total) % total;
  const maxScan = Math.min(total, 120);

  for (let offset = 0; offset < maxScan; offset++) {
    const idx = (base + offset) % total;
    const entry = entries[idx];
    if (!entry) continue;
    const endgame = extractDrillEndgame(entry.puzzle, level);
    if (endgame) {
      return {
        endgame,
        puzzleIndex: idx,
        nextCursor: (idx + 1) % total,
      };
    }
  }

  return null;
}

export function formatDrillGuideText(state: DrillState): string {
  if (state.scratchMode) {
    return `蓝色草稿推演中（已试 ${state.scratchOrder.length} 步，不计失误 · Esc 清空）`;
  }

  const cell = state.selectedCell;
  if (cell !== null && state.endgame.grid[cell] === 0) {
    const mask = state.endgame.candidates[cell]!;
    const count = POPCOUNT_512[mask]!;
    if (count === 2) {
      const b1 = mask & -mask;
      const b2 = mask ^ b1;
      const d1 = LOWEST_DIGIT_512[b1]!;
      const d2 = LOWEST_DIGIT_512[b2]!;
      return `已选 ${cellLabel(cell)}（候选 ${d1}/${d2}）：假设填 ${d1} 或 ${d2} 推出矛盾，填入另一数`;
    }
    if (count > 2) {
      return `已选 ${cellLabel(cell)}（${count} 个候选，非双值格）：请点选仅 2 个候选的双值格反证`;
    }
  }

  return `目标：反证破解任意 1 个双值格即过关（本题最短 ${state.endgame.chain.depth} 步，共 ${state.endgame.bivalueCells.length} 个双值格）`;
}

export function setDrillSelectedCell(state: DrillState, cell: number | null): DrillState {
  if (cell !== null && (cell < 0 || cell >= GRID_SIZE)) return state;
  if (state.selectedCell === cell) return state;
  return { ...state, selectedCell: cell };
}

export function setDrillInputMode(state: DrillState, inputMode: InputMode): DrillState {
  if (state.inputMode === inputMode) return state;
  return {
    ...state,
    inputMode,
    activeDigit: inputMode === 'cell-first' ? null : state.activeDigit,
  };
}

export function toggleDrillNotesMode(state: DrillState, force?: boolean): DrillState {
  const next = force ?? !state.notesMode;
  if (state.notesMode === next) return state;
  return {
    ...state,
    notesMode: next,
    scratchMode: next ? false : state.scratchMode,
  };
}

export function toggleDrillHighlightBivalue(state: DrillState, force?: boolean): DrillState {
  const next = force ?? !state.highlightBivalue;
  if (state.highlightBivalue === next) return state;
  return { ...state, highlightBivalue: next };
}

export function toggleDrillScratchMode(state: DrillState, force?: boolean): DrillState {
  if (state.status !== 'playing') return state;
  const next = force ?? !state.scratchMode;
  if (state.scratchMode === next) return state;
  return {
    ...state,
    scratchMode: next,
    notesMode: next ? false : state.notesMode,
    wrongCell: null,
    wrongMessage: null,
    guideMessage: null,
  };
}

export function clearDrillScratch(state: DrillState): DrillState {
  if (state.scratchOrder.length === 0) return state;
  return {
    ...state,
    scratchGrid: new Uint8Array(GRID_SIZE),
    scratchOrder: [],
  };
}

export function undoDrillScratch(state: DrillState): DrillState {
  if (state.scratchOrder.length === 0) return state;
  const lastCell = state.scratchOrder[state.scratchOrder.length - 1]!;
  const nextScratch = new Uint8Array(state.scratchGrid);
  nextScratch[lastCell] = 0;
  return {
    ...state,
    scratchGrid: nextScratch,
    scratchOrder: state.scratchOrder.slice(0, -1),
    selectedCell: lastCell,
  };
}

export function toggleDrillAllNotes(state: DrillState): DrillState {
  if (state.status !== 'playing') return state;
  if (hasAnyNotes(state.notes)) {
    return { ...state, notes: new Uint16Array(GRID_SIZE) };
  }
  return { ...state, notes: computeLegalCandidates(state.grid) };
}

export function eraseDrillCell(state: DrillState, cell: number): DrillState {
  if (state.status !== 'playing') return state;
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.endgame.grid[cell] !== 0) return state;

  if (state.scratchGrid[cell] !== 0) {
    const nextScratch = new Uint8Array(state.scratchGrid);
    nextScratch[cell] = 0;
    return {
      ...state,
      scratchGrid: nextScratch,
      scratchOrder: state.scratchOrder.filter((c) => c !== cell),
      selectedCell: cell,
    };
  }

  if (state.notes[cell] !== 0) {
    const nextNotes = new Uint16Array(state.notes);
    nextNotes[cell] = 0;
    return {
      ...state,
      notes: nextNotes,
      selectedCell: cell,
    };
  }

  return state;
}

/**
 * Returns conflict cells across `grid + scratchGrid` when scratch entries exist.
 */
export function getDrillConflictCells(state: DrillState): Set<number> {
  const conflicts = new Set<number>();
  if (state.wrongCell !== null) {
    conflicts.add(state.wrongCell);
  }
  if (state.scratchOrder.length > 0) {
    const combined = new Uint8Array(state.grid);
    for (let i = 0; i < GRID_SIZE; i++) {
      if (combined[i] === 0 && state.scratchGrid[i] !== 0) {
        combined[i] = state.scratchGrid[i]!;
      }
    }
    for (const c of findBoardConflicts(combined)) {
      conflicts.add(c);
    }
  }
  return conflicts;
}

export function submitDrillDigit(state: DrillState, cell: number, digit: Digit): DrillState {
  if (state.status !== 'playing') return state;
  if (cell < 0 || cell >= GRID_SIZE) return state;
  if (state.endgame.grid[cell] !== 0) return state;

  // Scratch hypothesis mode: place/toggle blue temporary draft digit without affecting attempts
  if (state.scratchMode) {
    const nextScratch = new Uint8Array(state.scratchGrid);
    let nextOrder: number[];
    if (nextScratch[cell] === digit) {
      nextScratch[cell] = 0;
      nextOrder = state.scratchOrder.filter((c) => c !== cell);
    } else {
      nextScratch[cell] = digit;
      nextOrder = [...state.scratchOrder.filter((c) => c !== cell), cell];
    }
    return {
      ...state,
      scratchGrid: nextScratch,
      scratchOrder: nextOrder,
      selectedCell: cell,
      wrongCell: null,
      wrongMessage: null,
      guideMessage: null,
    };
  }

  // Notes mode
  if (state.notesMode) {
    const nextNotes = new Uint16Array(state.notes);
    nextNotes[cell] = nextNotes[cell]! ^ DIGIT_BIT[digit]!;
    return {
      ...state,
      notes: nextNotes,
      selectedCell: cell,
    };
  }

  // Formal 1-step key falsification submission
  if (digit !== state.endgame.solution[cell]) {
    return {
      ...state,
      selectedCell: cell,
      attempts: state.attempts + 1,
      wrongCell: cell,
      wrongMessage: `${cellLabel(cell)} ≠ ${digit}：试试假设这里填 ${digit}，沿强链心算 3–5 步找出矛盾。`,
      guideMessage: null,
    };
  }

  // Digit matches solution: must be a bivalue cell with its own short contradiction chain.
  // Non-bivalue or unprovable cells give neutral guidance without penalizing `attempts`.
  const candCount = POPCOUNT_512[state.endgame.candidates[cell]!]!;
  if (candCount !== 2) {
    return {
      ...state,
      selectedCell: cell,
      wrongCell: null,
      wrongMessage: null,
      guideMessage: `${cellLabel(cell)} 有 ${candCount} 个候选数，并非双值格；道场请挑仅剩 2 个候选数的双值格做反证（可按 B 高亮）。`,
    };
  }

  const cellChain = findContradictionChainForCell(state.endgame.grid, cell, {
    initialCandidates: state.endgame.candidates,
    minDepth: 1,
    maxDepth: 8,
  });
  if (!cellChain || cellChain.provenDigit !== digit) {
    return {
      ...state,
      selectedCell: cell,
      wrongCell: null,
      wrongMessage: null,
      guideMessage: `${cellLabel(cell)} 当前暂无 8 步内强链可直接证伪；请换一个连锁更强的双值格（或按 H 查看示范链）。`,
    };
  }

  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);
  nextGrid[cell] = digit;
  nextNotes[cell] = 0;
  clearPeerNotes(nextNotes, cell, digit);

  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    scratchMode: false,
    scratchGrid: new Uint8Array(GRID_SIZE),
    scratchOrder: [],
    selectedCell: cell,
    status: 'solved',
    wrongCell: null,
    wrongMessage: null,
    guideMessage: null,
    activeChain: cellChain,
    chainStepIndex: cellChain.steps.length + 1,
    solvedCell: cell,
    solvedDigit: digit,
  };
}

export function tapDrillCell(state: DrillState, cell: number): DrillState {
  if (cell < 0 || cell >= GRID_SIZE) return state;
  const selected = setDrillSelectedCell(state, cell);
  if (state.status !== 'playing') return selected;
  if (state.inputMode === 'digit-first' && state.activeDigit !== null) {
    return submitDrillDigit(selected, cell, state.activeDigit);
  }
  return selected;
}

export function pressDrillDigit(state: DrillState, digit: Digit): DrillState {
  if (state.status !== 'playing') return state;
  if (state.inputMode === 'digit-first') {
    return {
      ...state,
      activeDigit: state.activeDigit === digit ? null : digit,
    };
  }
  if (state.selectedCell === null) return state;
  return submitDrillDigit(state, state.selectedCell, digit);
}

export function requestDrillHint(state: DrillState): DrillState {
  if (state.status !== 'playing') return state;
  const chain = state.endgame.chain;
  return {
    ...state,
    activeChain: chain,
    chainStepIndex: chain.steps.length + 1,
    usedHint: true,
    selectedCell: chain.startCell,
    wrongCell: null,
    wrongMessage: null,
    guideMessage: null,
  };
}

export function setDrillChainStep(state: DrillState, stepIndex: number): DrillState {
  if (!state.activeChain) return state;
  const maxIdx = state.activeChain.steps.length + 1;
  const clamped = Math.max(0, Math.min(maxIdx, stepIndex));
  if (clamped === state.chainStepIndex) return state;
  return { ...state, chainStepIndex: clamped };
}

export function stepDrillChain(state: DrillState, delta: number): DrillState {
  if (!state.activeChain) return state;
  return setDrillChainStep(state, state.chainStepIndex + delta);
}

export function dismissDrillHint(state: DrillState): DrillState {
  if (state.status === 'solved' || !state.activeChain) return state;
  return { ...state, activeChain: null, chainStepIndex: 0 };
}

export function applyDrillHintSolution(state: DrillState): DrillState {
  if (state.status !== 'playing') return state;
  const chain = state.activeChain ?? state.endgame.chain;
  const { startCell, provenDigit } = chain;
  const nextGrid = new Uint8Array(state.grid);
  const nextNotes = new Uint16Array(state.notes);
  nextGrid[startCell] = provenDigit;
  nextNotes[startCell] = 0;
  clearPeerNotes(nextNotes, startCell, provenDigit);

  return {
    ...state,
    grid: nextGrid,
    notes: nextNotes,
    scratchMode: false,
    scratchGrid: new Uint8Array(GRID_SIZE),
    scratchOrder: [],
    selectedCell: startCell,
    status: 'solved',
    wrongCell: null,
    wrongMessage: null,
    guideMessage: null,
    activeChain: chain,
    chainStepIndex: chain.steps.length + 1,
    usedHint: true,
    solvedCell: startCell,
    solvedDigit: provenDigit,
  };
}

export function recordDrillSolve(
  stats: DrillStats,
  state: DrillState,
  nextCursor: number,
  todayDateKey: string = getLocalDateKey(),
): DrillStats {
  const normalized = normalizeDrillStats(stats, todayDateKey);
  const cleanHit = state.attempts === 0 && !state.usedHint;
  const nextStreak = cleanHit ? normalized.currentStreak + 1 : 0;

  return {
    todayDateKey: normalized.todayDateKey,
    todaySolved: normalized.todaySolved + 1,
    totalSolved: normalized.totalSolved + 1,
    firstTrySolved: normalized.firstTrySolved + (cleanHit ? 1 : 0),
    currentStreak: nextStreak,
    bestStreak: Math.max(normalized.bestStreak, nextStreak),
    cursors: {
      ...normalized.cursors,
      [state.level]: nextCursor,
    },
  };
}
