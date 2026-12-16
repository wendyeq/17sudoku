import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Digit, PackEntry } from '../src/core/types.ts';
import {
  DEFAULT_SETTINGS,
  areSettingsEqual,
  createGameState,
  eraseCell,
  parseGameSettings,
  placeDigit,
  pressDigit,
  resolveHapticsEnabled,
  resolveSoundEnabled,
  setInputMode,
  setPaused,
  tapCell,
  tickTimer,
  toggleNote,
  toggleNotesMode,
  undo,
  type GameSettings,
} from '../src/web/state/game-store.ts';
import {
  detectDrillTransitionFeedback,
  detectGameTransitionFeedback,
} from '../src/web/utils/cell-feedback.ts';
import type { DrillState } from '../src/web/state/drill-meta.ts';
import { triggerHaptic } from '../src/web/utils/haptics.ts';
import { playTactileSound, unlockTactileAudio } from '../src/web/utils/tactile-audio.ts';

const SAMPLE_ENTRY: PackEntry = {
  puzzle:
    '530070000600195000098000060800060003400803001700020006060000280000419005000080079',
  maxTech: 'NS',
  score: 12,
  flag: 'L',
};

function createBaseGame(errorMode: 'conflict' | 'solution' = 'conflict') {
  return createGameState(
    SAMPLE_ENTRY,
    { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
    { settings: { errorMode } },
  );
}

describe('GameSettings soundEnabled & hapticsEnabled compatibility', () => {
  it('defaults both soundEnabled and hapticsEnabled to true when omitted (legacy saves)', () => {
    expect(resolveSoundEnabled(DEFAULT_SETTINGS)).toBe(true);
    expect(resolveHapticsEnabled(DEFAULT_SETTINGS)).toBe(true);

    const legacy = parseGameSettings({
      theme: 'eyecare',
      inputMode: 'cell-first',
      errorMode: 'conflict',
    });
    expect(legacy).not.toBeNull();
    expect(resolveSoundEnabled(legacy!)).toBe(true);
    expect(resolveHapticsEnabled(legacy!)).toBe(true);
  });

  it('parses explicit boolean soundEnabled and hapticsEnabled fields and ignores invalid types', () => {
    const parsed = parseGameSettings({
      soundEnabled: false,
      hapticsEnabled: false,
    });
    expect(parsed).toEqual({
      theme: 'auto',
      inputMode: 'cell-first',
      errorMode: 'conflict',
      soundEnabled: false,
      hapticsEnabled: false,
    });
    expect(resolveSoundEnabled(parsed!)).toBe(false);
    expect(resolveHapticsEnabled(parsed!)).toBe(false);

    const withInvalid = parseGameSettings({
      theme: 'dark',
      soundEnabled: 'no' as unknown as boolean,
      hapticsEnabled: 0 as unknown as boolean,
    });
    expect(withInvalid).toEqual({
      theme: 'dark',
      inputMode: 'cell-first',
      errorMode: 'conflict',
    });
    expect(resolveSoundEnabled(withInvalid!)).toBe(true);
    expect(resolveHapticsEnabled(withInvalid!)).toBe(true);
  });

  it('compares settings equality using resolved defaults for sound and haptics', () => {
    const implicitOn: GameSettings = { ...DEFAULT_SETTINGS };
    const explicitOn: GameSettings = {
      ...DEFAULT_SETTINGS,
      soundEnabled: true,
      hapticsEnabled: true,
    };
    const soundOff: GameSettings = {
      ...DEFAULT_SETTINGS,
      soundEnabled: false,
    };
    const hapticsOff: GameSettings = {
      ...DEFAULT_SETTINGS,
      hapticsEnabled: false,
    };

    expect(areSettingsEqual(implicitOn, explicitOn)).toBe(true);
    expect(areSettingsEqual(implicitOn, soundOff)).toBe(false);
    expect(areSettingsEqual(implicitOn, hapticsOff)).toBe(false);
  });
});

describe('detectGameTransitionFeedback', () => {
  it('emits placed animation and place cue for a valid single-cell placement', () => {
    const prev = createBaseGame('conflict');
    const correctDigit = prev.solution[2] as Digit;
    const next = placeDigit(prev, 2, correctDigit);

    expect(detectGameTransitionFeedback(prev, next, false)).toEqual({
      cellEffect: { cell: 2, kind: 'placed' },
      soundCue: 'place',
      haptic: 'light',
      isValidPlacement: true,
    });
  });

  it('upgrades cue to unit-complete and medium haptic when a unit completes', () => {
    const prev = createBaseGame('conflict');
    const correctDigit = prev.solution[2] as Digit;
    const next = placeDigit(prev, 2, correctDigit);

    expect(detectGameTransitionFeedback(prev, next, true)).toEqual({
      cellEffect: { cell: 2, kind: 'placed' },
      soundCue: 'unit-complete',
      haptic: 'medium',
      isValidPlacement: false,
    });
  });

  it('emits error animation and error cue (never place) on rule conflict or wrong solution', () => {
    // Rule conflict in conflict mode (5 already exists at cell 0 in row 0)
    const prevConflict = createBaseGame('conflict');
    const nextConflict = placeDigit(prevConflict, 2, 5);
    expect(detectGameTransitionFeedback(prevConflict, nextConflict, false)).toEqual({
      cellEffect: { cell: 2, kind: 'error' },
      soundCue: 'error',
      haptic: 'error',
      isValidPlacement: false,
    });

    // Wrong vs solution in solution mode (even if no peer conflict)
    const prevSol = createBaseGame('solution');
    const wrongDigit: Digit = prevSol.solution[2] === 1 ? 2 : 1;
    const nextSol = placeDigit(prevSol, 2, wrongDigit);
    expect(detectGameTransitionFeedback(prevSol, nextSol, false)).toEqual({
      cellEffect: { cell: 2, kind: 'error' },
      soundCue: 'error',
      haptic: 'error',
      isValidPlacement: false,
    });
  });

  it('emits win cue without stacking unit-complete on the terminal winning move', () => {
    let state = createBaseGame('solution');
    let lastEmpty = -1;
    for (let i = 0; i < 81; i++) {
      if (state.grid[i] === 0) lastEmpty = i;
    }
    for (let i = 0; i < 81; i++) {
      if (i !== lastEmpty && state.grid[i] === 0) {
        state = placeDigit(state, i, state.solution[i] as Digit);
      }
    }
    const wonState = placeDigit(state, lastEmpty, state.solution[lastEmpty] as Digit);
    expect(wonState.status).toBe('won');

    expect(detectGameTransitionFeedback(state, wonState, true)).toEqual({
      cellEffect: { cell: lastEmpty, kind: 'placed' },
      soundCue: 'win',
      haptic: 'medium',
      isValidPlacement: false,
    });
  });

  it('emits noted animation and note cue when toggling a candidate note', () => {
    const prev = createBaseGame('conflict');
    const legalDigit = prev.solution[2] as Digit;
    const next = toggleNote(prev, 2, legalDigit);

    expect(detectGameTransitionFeedback(prev, next, false)).toEqual({
      cellEffect: { cell: 2, kind: 'noted' },
      soundCue: 'note',
      haptic: 'light',
      isValidPlacement: false,
    });
  });

  it('emits erase cue on eraseCell and undo', () => {
    const base = createBaseGame('conflict');
    const placed = placeDigit(base, 2, base.solution[2] as Digit);

    const erased = eraseCell(placed, 2);
    expect(detectGameTransitionFeedback(placed, erased, false)).toEqual({
      cellEffect: null,
      soundCue: 'erase',
      haptic: 'light',
      isValidPlacement: false,
    });

    const undone = undo(placed);
    expect(detectGameTransitionFeedback(placed, undone, false)).toEqual({
      cellEffect: null,
      soundCue: 'erase',
      haptic: 'light',
      isValidPlacement: false,
    });
  });

  it('emits toggle-on/toggle-off for notesMode & inputMode and tap for selection', () => {
    const base = createBaseGame('conflict');
    const notesOn = toggleNotesMode(base, true);
    expect(detectGameTransitionFeedback(base, notesOn, false).soundCue).toBe('toggle-on');
    expect(detectGameTransitionFeedback(notesOn, toggleNotesMode(notesOn, false), false).soundCue).toBe(
      'toggle-off',
    );

    const digitFirst = setInputMode(base, 'digit-first');
    expect(detectGameTransitionFeedback(base, digitFirst, false).soundCue).toBe('toggle-on');
    expect(detectGameTransitionFeedback(digitFirst, setInputMode(digitFirst, 'cell-first'), false).soundCue).toBe(
      'toggle-off',
    );

    const selected = tapCell(base, 10);
    expect(detectGameTransitionFeedback(base, selected, false).soundCue).toBe('tap');

    const lockedDigit = pressDigit(digitFirst, 7);
    expect(detectGameTransitionFeedback(digitFirst, lockedDigit, false).soundCue).toBe('tap');
  });

  it('emits no feedback for pure timer ticks or pause toggles', () => {
    const base = createBaseGame('conflict');
    expect(detectGameTransitionFeedback(base, tickTimer(base, 1), false).soundCue).toBeNull();
    expect(detectGameTransitionFeedback(base, setPaused(base, true), false).soundCue).toBeNull();
  });
});

describe('detectDrillTransitionFeedback', () => {
  function createMockDrillState(): DrillState {
    const emptyGrid = new Uint8Array(81);
    const emptyNotes = new Uint16Array(81);
    const endgame = {
      sourcePuzzle: '0'.repeat(81),
      grid: emptyGrid,
      solution: emptyGrid,
      candidates: emptyNotes,
      emptyCount: 10,
      bivalueCells: [10],
      directSingleCells: new Set<number>(),
      chain: {
        startCell: 10,
        startCandidates: [1 as Digit, 2 as Digit] as const,
        assumedDigit: 1 as Digit,
        provenDigit: 2 as Digit,
        depth: 2,
        steps: [],
        contradiction: { kind: 'empty-cell' as const, cell: 11, cells: [11] },
        explanation: '',
      },
    };
    return {
      level: 'short',
      puzzleIndex: 0,
      endgame,
      grid: new Uint8Array(81),
      notes: new Uint16Array(81),
      selectedCell: null,
      activeDigit: null,
      inputMode: 'cell-first',
      notesMode: false,
      highlightBivalue: true,
      scratchMode: false,
      scratchGrid: new Uint8Array(81),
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

  it('emits win fanfare on drill solved, error shake on wrong attempt, and place/erase on scratch steps', () => {
    const base = createMockDrillState();

    const solved: DrillState = { ...base, status: 'solved', solvedCell: 10, solvedDigit: 2 };
    expect(detectDrillTransitionFeedback(base, solved)).toEqual({
      cellEffect: { cell: 10, kind: 'placed' },
      soundCue: 'win',
      haptic: 'medium',
      isValidPlacement: false,
    });

    const wrong: DrillState = { ...base, attempts: 1, wrongCell: 10, wrongMessage: '不对' };
    expect(detectDrillTransitionFeedback(base, wrong)).toEqual({
      cellEffect: { cell: 10, kind: 'error' },
      soundCue: 'error',
      haptic: 'error',
      isValidPlacement: false,
    });

    const scratchAdded: DrillState = { ...base, scratchMode: true, scratchOrder: [15] };
    expect(detectDrillTransitionFeedback({ ...base, scratchMode: true }, scratchAdded)).toEqual({
      cellEffect: { cell: 15, kind: 'placed' },
      soundCue: 'place',
      haptic: 'light',
      isValidPlacement: true,
    });

    const scratchUndone: DrillState = { ...scratchAdded, scratchOrder: [] };
    expect(detectDrillTransitionFeedback(scratchAdded, scratchUndone)).toEqual({
      cellEffect: null,
      soundCue: 'erase',
      haptic: 'light',
      isValidPlacement: false,
    });
  });

  it('emits toggle and tap cues for drill helpers and cell selection', () => {
    const base = createMockDrillState();
    expect(detectDrillTransitionFeedback(base, { ...base, scratchMode: true }).soundCue).toBe('toggle-on');
    expect(detectDrillTransitionFeedback(base, { ...base, highlightBivalue: false }).soundCue).toBe('toggle-off');
    expect(detectDrillTransitionFeedback(base, { ...base, selectedCell: 10 }).soundCue).toBe('tap');
    expect(detectDrillTransitionFeedback(base, { ...base, chainStepIndex: 1 }).soundCue).toBe('tap');
  });
});

describe('haptics & tactile audio safe fallbacks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls navigator.vibrate when available and enabled, and skips when disabled', () => {
    const vibrateSpy = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate: vibrateSpy, userAgent: 'Android', maxTouchPoints: 5 });

    triggerHaptic('light', false);
    expect(vibrateSpy).not.toHaveBeenCalled();

    triggerHaptic('light', true);
    expect(vibrateSpy).toHaveBeenCalledWith(10);

    triggerHaptic('medium', true);
    expect(vibrateSpy).toHaveBeenCalledWith(18);

    triggerHaptic('error', true);
    expect(vibrateSpy).toHaveBeenCalledWith([24, 32, 24]);
  });

  it('silently no-ops Web Audio calls in headless/Node environments', () => {
    expect(() => unlockTactileAudio(true)).not.toThrow();
    expect(() => playTactileSound('place', true, { comboStep: 1 })).not.toThrow();
    expect(() => playTactileSound('win', false)).not.toThrow();
  });
});
