import { GRID_SIZE, POPCOUNT_512 } from '../../core/constants.ts';
import {
  getErrorCells,
  hasAnyNotes,
  resolveGameVariant,
  type GameState,
} from '../state/board-state.ts';
import type { DrillState } from '../state/drill-meta.ts';
import type { HapticPattern } from './haptics.ts';
import type { TactileSoundCue } from './tactile-audio.ts';

export type CellEffectKind = 'placed' | 'noted' | 'error';

export interface CellFeedbackEffect {
  readonly cell: number;
  readonly kind: CellEffectKind;
}

export interface GameTransitionFeedback {
  readonly cellEffect: CellFeedbackEffect | null;
  readonly soundCue: TactileSoundCue | null;
  readonly haptic: HapticPattern | null;
  /** True when this transition is a valid single-cell digit placement (used for combo pitch modulation). */
  readonly isValidPlacement: boolean;
}

const EMPTY_FEEDBACK: GameTransitionFeedback = {
  cellEffect: null,
  soundCue: null,
  haptic: null,
  isValidPlacement: false,
};

function isSameGameSession(prev: GameState, next: GameState): boolean {
  if (resolveGameVariant(prev) !== resolveGameVariant(next)) return false;
  if (prev.startedAt !== next.startedAt) return false;
  if (prev.source.kind !== next.source.kind) return false;
  if (prev.source.tier !== next.source.tier) return false;
  if (prev.source.puzzleIndex !== next.source.puzzleIndex) return false;
  if (
    prev.source.kind === 'daily' &&
    next.source.kind === 'daily' &&
    prev.source.dateKey !== next.source.dateKey
  ) {
    return false;
  }
  return true;
}

/**
 * Pure transition classifier comparing `prev` and `next` GameState snapshots to derive:
 * - Single-cell visual micro-animation (`placed` / `noted` / `error`)
 * - NES 2A03 sound cue (respecting win > unit-complete > error > place precedence)
 * - Haptic pattern (`light` / `medium` / `error`)
 */
export function detectGameTransitionFeedback(
  prev: GameState,
  next: GameState,
  hasUnitCompletion: boolean,
): GameTransitionFeedback {
  if (prev === next) return EMPTY_FEEDBACK;
  if (!isSameGameSession(prev, next)) return EMPTY_FEEDBACK;

  // Terminal win transition: play 'win' fanfare (never stack 'unit-complete')
  if (prev.status === 'playing' && next.status === 'won') {
    let placedCell = -1;
    let changedCount = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (prev.grid[i] !== next.grid[i]) {
        placedCell = i;
        changedCount++;
      }
    }
    return {
      cellEffect:
        changedCount === 1 && placedCell !== -1 && next.grid[placedCell] !== 0
          ? { cell: placedCell, kind: 'placed' }
          : null,
      soundCue: 'win',
      haptic: 'medium',
      isValidPlacement: false,
    };
  }

  // Only emit gameplay feedback during active play (ignore pause transitions)
  if (prev.isPaused !== next.isPaused) {
    return EMPTY_FEEDBACK;
  }

  // Selection tap on a won board still gives subtle tap feedback
  if (prev.status !== 'playing' || next.status !== 'playing') {
    if (prev.selectedCell !== next.selectedCell) {
      return {
        cellEffect: null,
        soundCue: 'tap',
        haptic: 'light',
        isValidPlacement: false,
      };
    }
    return EMPTY_FEEDBACK;
  }

  const isUndo = next.undoStack.length < prev.undoStack.length;
  const isRedo = next.redoStack.length < prev.redoStack.length && next.undoStack.length > prev.undoStack.length;

  // 1. Check grid changes
  if (prev.grid !== next.grid) {
    let changedCell = -1;
    let changedCount = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (prev.grid[i] !== next.grid[i]) {
        changedCell = i;
        changedCount++;
      }
    }

    if (isUndo) {
      return {
        cellEffect: null,
        soundCue: 'erase',
        haptic: 'light',
        isValidPlacement: false,
      };
    }

    if (changedCount === 1 && changedCell !== -1) {
      const nextVal = next.grid[changedCell]!;
      if (nextVal === 0) {
        return {
          cellEffect: null,
          soundCue: 'erase',
          haptic: 'light',
          isValidPlacement: false,
        };
      }

      const errorCells = getErrorCells(next);
      if (errorCells.has(changedCell)) {
        return {
          cellEffect: { cell: changedCell, kind: 'error' },
          soundCue: 'error',
          haptic: 'error',
          isValidPlacement: false,
        };
      }

      return {
        cellEffect: { cell: changedCell, kind: 'placed' },
        soundCue: hasUnitCompletion ? 'unit-complete' : 'place',
        haptic: hasUnitCompletion ? 'medium' : 'light',
        isValidPlacement: !hasUnitCompletion && !isRedo,
      };
    }

    if (changedCount > 1) {
      return {
        cellEffect: null,
        soundCue: isRedo ? 'place' : 'erase',
        haptic: 'light',
        isValidPlacement: false,
      };
    }
  }

  // 2. Check notes changes
  if (prev.notes !== next.notes) {
    if (isUndo) {
      return {
        cellEffect: null,
        soundCue: 'erase',
        haptic: 'light',
        isValidPlacement: false,
      };
    }

    let changedCell = -1;
    let changedCount = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (prev.notes[i] !== next.notes[i]) {
        changedCell = i;
        changedCount++;
      }
    }

    if (changedCount === 1 && changedCell !== -1) {
      const diffMask = (prev.notes[changedCell]! ^ next.notes[changedCell]!) & 0x1ff;
      const flippedBits = POPCOUNT_512[diffMask] ?? 0;
      if (next.notes[changedCell] === 0 && flippedBits > 1) {
        return {
          cellEffect: null,
          soundCue: 'erase',
          haptic: 'light',
          isValidPlacement: false,
        };
      }
      return {
        cellEffect: { cell: changedCell, kind: 'noted' },
        soundCue: 'note',
        haptic: 'light',
        isValidPlacement: false,
      };
    }

    if (changedCount > 1) {
      const clearedAll = !hasAnyNotes(next.notes);
      return {
        cellEffect: null,
        soundCue: clearedAll ? 'erase' : 'note',
        haptic: 'light',
        isValidPlacement: false,
      };
    }
  }

  // 3. Mode / notes toggles
  if (prev.notesMode !== next.notesMode) {
    return {
      cellEffect: null,
      soundCue: next.notesMode ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }

  if (prev.inputMode !== next.inputMode) {
    return {
      cellEffect: null,
      soundCue: next.inputMode === 'digit-first' ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }

  // 4. Cell selection / digit lock / active chain hint stepping
  const chainStepped =
    prev.activeHint?.mode === 'chain' &&
    next.activeHint?.mode === 'chain' &&
    prev.activeHint.stepIndex !== next.activeHint.stepIndex;

  if (
    prev.selectedCell !== next.selectedCell ||
    prev.activeDigit !== next.activeDigit ||
    chainStepped
  ) {
    return {
      cellEffect: null,
      soundCue: 'tap',
      haptic: 'light',
      isValidPlacement: false,
    };
  }

  return EMPTY_FEEDBACK;
}

function isSameDrillSession(prev: DrillState, next: DrillState): boolean {
  return (
    prev.level === next.level &&
    prev.puzzleIndex === next.puzzleIndex &&
    prev.endgame === next.endgame
  );
}

/**
 * Pure transition classifier for Contradiction Drill mode, deriving cell micro-animation,
 * NES 2A03 sound cue, and haptic pattern.
 */
export function detectDrillTransitionFeedback(
  prev: DrillState,
  next: DrillState,
): GameTransitionFeedback {
  if (prev === next) return EMPTY_FEEDBACK;
  if (!isSameDrillSession(prev, next)) return EMPTY_FEEDBACK;

  // 1. Solved drill endgame -> victory brass fanfare
  if (prev.status === 'playing' && next.status === 'solved') {
    return {
      cellEffect:
        next.solvedCell !== null ? { cell: next.solvedCell, kind: 'placed' } : null,
      soundCue: 'win',
      haptic: 'medium',
      isValidPlacement: false,
    };
  }

  // 2. Wrong attempt (contradiction not proven / wrong digit)
  if (
    next.attempts > prev.attempts ||
    (next.wrongCell !== null && next.wrongCell !== prev.wrongCell)
  ) {
    return {
      cellEffect: next.wrongCell !== null ? { cell: next.wrongCell, kind: 'error' } : null,
      soundCue: 'error',
      haptic: 'error',
      isValidPlacement: false,
    };
  }

  // 3. Scratch-mode deduction steps (blue temporary placements)
  if (prev.scratchOrder !== next.scratchOrder) {
    if (next.scratchOrder.length > prev.scratchOrder.length) {
      const lastCell = next.scratchOrder[next.scratchOrder.length - 1];
      return {
        cellEffect: lastCell !== undefined ? { cell: lastCell, kind: 'placed' } : null,
        soundCue: 'place',
        haptic: 'light',
        isValidPlacement: true,
      };
    }
    if (next.scratchOrder.length < prev.scratchOrder.length) {
      return {
        cellEffect: null,
        soundCue: 'erase',
        haptic: 'light',
        isValidPlacement: false,
      };
    }
  }

  // 4. Notes changes
  if (prev.notes !== next.notes) {
    let changedCell = -1;
    let changedCount = 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (prev.notes[i] !== next.notes[i]) {
        changedCell = i;
        changedCount++;
      }
    }

    if (changedCount === 1 && changedCell !== -1) {
      const diffMask = (prev.notes[changedCell]! ^ next.notes[changedCell]!) & 0x1ff;
      const flippedBits = POPCOUNT_512[diffMask] ?? 0;
      if (next.notes[changedCell] === 0 && flippedBits > 1) {
        return {
          cellEffect: null,
          soundCue: 'erase',
          haptic: 'light',
          isValidPlacement: false,
        };
      }
      return {
        cellEffect: { cell: changedCell, kind: 'noted' },
        soundCue: 'note',
        haptic: 'light',
        isValidPlacement: false,
      };
    }

    if (changedCount > 1) {
      const clearedAll = !hasAnyNotes(next.notes);
      return {
        cellEffect: null,
        soundCue: clearedAll ? 'erase' : 'note',
        haptic: 'light',
        isValidPlacement: false,
      };
    }
  }

  // 5. Mode / helper toggles
  if (prev.notesMode !== next.notesMode) {
    return {
      cellEffect: null,
      soundCue: next.notesMode ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }
  if (prev.scratchMode !== next.scratchMode) {
    return {
      cellEffect: null,
      soundCue: next.scratchMode ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }
  if (prev.highlightBivalue !== next.highlightBivalue) {
    return {
      cellEffect: null,
      soundCue: next.highlightBivalue ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }
  if (prev.inputMode !== next.inputMode) {
    return {
      cellEffect: null,
      soundCue: next.inputMode === 'digit-first' ? 'toggle-on' : 'toggle-off',
      haptic: 'light',
      isValidPlacement: false,
    };
  }

  // 6. Cell selection / digit lock / chain stepping
  if (
    prev.selectedCell !== next.selectedCell ||
    prev.activeDigit !== next.activeDigit ||
    prev.chainStepIndex !== next.chainStepIndex
  ) {
    return {
      cellEffect: null,
      soundCue: 'tap',
      haptic: 'light',
      isValidPlacement: false,
    };
  }

  return EMPTY_FEEDBACK;
}
