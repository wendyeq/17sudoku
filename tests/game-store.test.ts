import { describe, expect, it } from 'vitest';
import {
  DIGIT_BIT,
  PEERS,
  gridToString,
  humanSolve,
  isValidSolution,
  solveBitmask,
} from '../src/core/index.ts';
import type { Digit, PackEntry } from '../src/core/types.ts';
import {
  DEFAULT_SETTINGS,
  applyActiveHint,
  applySolutionFallbackHint,
  arePlayerStatsEqual,
  areSettingsEqual,
  clearAllNotes,
  computeDailyStreaks,
  computeLegalCandidates,
  computeSolution,
  createCompletedGameState,
  createEmptyPlayerStats,
  createGameState,
  eraseCell,
  fillLegalNotes,
  getCellVisibleNotes,
  getErrorCells,
  getRemainingDigitCounts,
  getVisibleNotes,
  hasAnyNotes,
  hasAnyVisibleNotes,
  isThemeMode,
  normalizePlayerStats,
  parseGameSettings,
  pickNextUnplayedIndex,
  placeDigit,
  pressDigit,
  recordGameWin,
  redo,
  requestPlacementHint,
  requestStepHint,
  resolveTheme,
  restartGame,
  setErrorMode,
  setInputMode,
  tapCell,
  tickTimer,
  toggleAllNotes,
  toggleNote,
  toggleNotesMode,
  undo,
} from '../src/web/state/game-store.ts';
import {
  clearDailyGameState,
  deserializeGameState,
  loadDailyGameState,
  loadGameState,
  loadSettings,
  loadStats,
  saveDailyGameState,
  saveGameState,
  saveMergedStats,
  saveSettings,
  saveStats,
  serializeGameState,
} from '../src/web/state/persistence.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';
import { buildWinSummary, findWinOriginCell } from '../src/web/utils/win-summary.ts';

const EASY_ENTRY: PackEntry = {
  puzzle:
    '530070000600195000098000060800060003400803001700020006060000280000419005000080079',
  maxTech: 'HS_BOX',
  score: 52,
  flag: 'L',
};

const LOCKED_ENTRY: PackEntry = {
  puzzle:
    '000000012008030000000000040120500000000004700060000000507000300000620000000100000',
  maxTech: 'LOCKED',
  score: 120,
  flag: 'L',
};

const GUESS_ENTRY: PackEntry = {
  puzzle:
    '000000012400090000000000050070200000600000400000108000018000000000030700502000000',
  maxTech: 'GUESS',
  score: 300,
  flag: 'G',
};

describe('game-store', () => {
  it('computes solution via humanSolve for L puzzles and falls back to solveFirstSolution for G puzzles', () => {
    const solL = computeSolution(EASY_ENTRY);
    expect(isValidSolution(solL)).toBe(true);
    expect(gridToString(solL)).toBe(solveBitmask(EASY_ENTRY.puzzle, 2).solutionString);

    const solG = computeSolution(GUESS_ENTRY);
    expect(isValidSolution(solG)).toBe(true);
    expect(gridToString(solG)).toBe(solveBitmask(GUESS_ENTRY.puzzle, 2).solutionString);
  });

  it('supports cell-first and digit-first dual input modes', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    expect(state.inputMode).toBe('cell-first');

    // Cell-first: tap empty cell 2 (R1C3), then press digit 4
    state = tapCell(state, 2);
    expect(state.selectedCell).toBe(2);
    state = pressDigit(state, 4);
    expect(state.grid[2]).toBe(4);

    // Switch to digit-first: press digit 8 to lock, clearing any previous cell selection
    state = setInputMode(state, 'digit-first');
    state = pressDigit(state, 8);
    expect(state.activeDigit).toBe(8);
    expect(state.selectedCell).toBeNull();

    state = tapCell(state, 3);
    expect(state.grid[3]).toBe(8);
    state = tapCell(state, 5);
    expect(state.grid[5]).toBe(8);

    // Tapping a cell already containing the locked digit erases it
    state = tapCell(state, 5);
    expect(state.grid[5]).toBe(0);

    // Tapping a given cell (cell 0 = 5) selects it without overwriting
    state = tapCell(state, 0);
    expect(state.selectedCell).toBe(0);
    expect(state.grid[0]).toBe(5);

    // Switching locked digit clears the selected given cell
    state = pressDigit(state, 7);
    expect(state.activeDigit).toBe(7);
    expect(state.selectedCell).toBeNull();

    // Selecting a cell again and unlocking the active digit also clears selectedCell
    state = tapCell(state, 0);
    expect(state.selectedCell).toBe(0);
    state = pressDigit(state, 7);
    expect(state.activeDigit).toBeNull();
    expect(state.selectedCell).toBeNull();
  });

  it('manages 9-bit notes: manual toggle, dynamic peer hiding on placement, and fillLegalNotes', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });

    // Cell 2 (R1C3) and Cell 5 (R1C6) are peers in Row 1 where digit 4 is puzzle-legal;
    // Cell 73 (R9C2) is an empty non-peer of Cell 2 where digit 4 is also puzzle-legal.
    state = toggleNotesMode(state, true);
    state = tapCell(state, 2);
    state = pressDigit(state, 4);
    state = toggleNote(state, 5, 4);
    state = toggleNote(state, 5, 6);
    state = toggleNote(state, 73, 4);

    let visible = getVisibleNotes(state.grid, state.notes);
    expect((visible[2]! & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((visible[5]! & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((visible[73]! & DIGIT_BIT[4]!) !== 0).toBe(true);

    // Place 4 at cell 2 -> dynamically hides cell 2 notes and peer cell 5's bit 4,
    // keeps peer's bit 6 and non-peer cell 73's bit 4 visible
    state = toggleNotesMode(state, false);
    state = placeDigit(state, 2, 4);
    visible = getVisibleNotes(state.grid, state.notes);
    expect(visible[2]).toBe(0);
    expect((visible[5]! & DIGIT_BIT[4]!) === 0).toBe(true);
    expect((visible[5]! & DIGIT_BIT[6]!) !== 0).toBe(true);
    expect((visible[73]! & DIGIT_BIT[4]!) !== 0).toBe(true);

    // fillLegalNotes visibly matches computeLegalCandidates(state.grid)
    state = fillLegalNotes(state);
    visible = getVisibleNotes(state.grid, state.notes);
    expect(visible[2]).toBe(0); // filled cell displays 0 notes
    for (const peer of PEERS[2]!) {
      if (state.grid[peer] === 0) {
        expect((visible[peer]! & DIGIT_BIT[4]!) === 0).toBe(true);
      }
    }
    expect(visible[5]!).toBeGreaterThan(0);

    // Undo restores previous visible notes cleanly
    const beforeFill = undo(state);
    expect(getCellVisibleNotes(beforeFill.grid, beforeFill.notes, 5)).toBe(DIGIT_BIT[6]);
  });

  it('restores own and peer candidates on erase/replace (Scheme C+), handles multi-conflict order independence, and guards hidden bits', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    // Cell 2 (R1C3), Cell 5 (R1C6), Cell 6 (R1C7) are in Row 1; digit 4 is legal in all three.
    // Cell 50 (R6C6) is in Col 6 (peer of Cell 5, non-peer of Cell 2); digit 4 is legal at Cell 50.
    state = fillLegalNotes(state);
    const initialVisible = getVisibleNotes(state.grid, state.notes);
    expect((initialVisible[2]! & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((initialVisible[5]! & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((initialVisible[6]! & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((initialVisible[50]! & DIGIT_BIT[4]!) !== 0).toBe(true);

    // 1. Manually eliminate candidate 4 from Cell 6 (logical elimination)
    state = toggleNote(state, 6, 4);
    expect((getCellVisibleNotes(state.grid, state.notes, 6) & DIGIT_BIT[4]!) === 0).toBe(true);

    // 2. Place 4 at Cell 2 -> hides Cell 2 notes and peer Cell 5's bit 4
    const beforePlaceVisible = getVisibleNotes(state.grid, state.notes);
    state = placeDigit(state, 2, 4);
    expect(getCellVisibleNotes(state.grid, state.notes, 2)).toBe(0);
    expect((getCellVisibleNotes(state.grid, state.notes, 5) & DIGIT_BIT[4]!) === 0).toBe(true);

    // 3. Erase Cell 2 -> restores Cell 2's own notes AND Cell 5's bit 4,
    // while keeping Cell 6's manual elimination of 4 permanently removed!
    state = eraseCell(state, 2);
    expect(Array.from(getVisibleNotes(state.grid, state.notes))).toEqual(
      Array.from(beforePlaceVisible),
    );
    expect((getCellVisibleNotes(state.grid, state.notes, 6) & DIGIT_BIT[4]!) === 0).toBe(true);

    // 4. Second erase on now-empty Cell 2 wipes Cell 2's notes without affecting peers
    state = eraseCell(state, 2);
    expect(getCellVisibleNotes(state.grid, state.notes, 2)).toBe(0);
    expect((getCellVisibleNotes(state.grid, state.notes, 5) & DIGIT_BIT[4]!) !== 0).toBe(true);

    // 5. Multi-conflict order independence: place two 4s covering Cell 5 (Row 1 Cell 2 & Col 6 Cell 50)
    state = fillLegalNotes(state);
    const two4A = placeDigit(placeDigit(state, 2, 4), 50, 4);
    expect((getCellVisibleNotes(two4A.grid, two4A.notes, 5) & DIGIT_BIT[4]!) === 0).toBe(true);
    // Erase first placed (Cell 2) -> Cell 5 STILL hides 4 because Cell 50 has 4
    const afterEraseFirst = eraseCell(two4A, 2);
    expect((getCellVisibleNotes(afterEraseFirst.grid, afterEraseFirst.notes, 5) & DIGIT_BIT[4]!) === 0).toBe(true);
    // Erase second placed (Cell 50) -> Cell 5 RESTORES 4!
    const afterEraseBoth = eraseCell(afterEraseFirst, 50);
    expect((getCellVisibleNotes(afterEraseBoth.grid, afterEraseBoth.notes, 5) & DIGIT_BIT[4]!) !== 0).toBe(true);
    // Reverse erase order yields identical visible notes
    const reverseEraseBoth = eraseCell(eraseCell(two4A, 50), 2);
    expect(Array.from(getVisibleNotes(afterEraseBoth.grid, afterEraseBoth.notes))).toEqual(
      Array.from(getVisibleNotes(reverseEraseBoth.grid, reverseEraseBoth.notes)),
    );

    // 6. Replacing digit directly releases old digit and hides new digit on peers
    // At Cell 2 (R1C3), both 2 and 4 are legal; at Cell 5 (R1C6), both 2 and 4 are legal
    let replaceState = placeDigit(state, 2, 4);
    expect((getCellVisibleNotes(replaceState.grid, replaceState.notes, 5) & DIGIT_BIT[4]!) === 0).toBe(true);
    expect((getCellVisibleNotes(replaceState.grid, replaceState.notes, 5) & DIGIT_BIT[2]!) !== 0).toBe(true);
    replaceState = placeDigit(replaceState, 2, 2);
    expect((getCellVisibleNotes(replaceState.grid, replaceState.notes, 5) & DIGIT_BIT[4]!) !== 0).toBe(true);
    expect((getCellVisibleNotes(replaceState.grid, replaceState.notes, 5) & DIGIT_BIT[2]!) === 0).toBe(true);

    // 7. Scheme C+: placing a wrong digit BEFORE clicking fillLegalNotes, then erasing it,
    // still restores legal candidates on both the erased cell and its peers while keeping manual eliminations
    let preFill = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    preFill = placeDigit(preFill, 2, 2); // wrong entry before filling candidates
    preFill = fillLegalNotes(preFill);
    expect(Array.from(getVisibleNotes(preFill.grid, preFill.notes))).toEqual(
      Array.from(computeLegalCandidates(preFill.grid)),
    );
    // Manually eliminate candidate 6 on Cell 5
    preFill = toggleNote(preFill, 5, 6);
    // Erase the early mistaken digit 2 at Cell 2
    preFill = eraseCell(preFill, 2);
    const afterEarlyErase = getVisibleNotes(preFill.grid, preFill.notes);
    expect(afterEarlyErase[2]).toBe(computeLegalCandidates(preFill.grid)[2]);
    expect((afterEarlyErase[5]! & DIGIT_BIT[2]!) !== 0).toBe(true);
    expect((afterEarlyErase[5]! & DIGIT_BIT[6]!) === 0).toBe(true);

    // 8. toggleNote blocks peer-conflicting digits (no invisible bit flip, no phantom undo step)
    const placed4 = placeDigit(state, 2, 4);
    const blockedToggle = toggleNote(placed4, 5, 4);
    expect(blockedToggle).toBe(placed4);
    expect(blockedToggle.undoStack.length).toBe(placed4.undoStack.length);

    // 9. Empty cell with ONLY hidden notes is a no-op on eraseCell (no phantom undo step)
    let hiddenOnly = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    hiddenOnly = toggleNote(hiddenOnly, 5, 4);
    hiddenOnly = placeDigit(hiddenOnly, 2, 4); // hides cell 5's only note (4)
    expect(getCellVisibleNotes(hiddenOnly.grid, hiddenOnly.notes, 5)).toBe(0);
    expect(hasAnyVisibleNotes(hiddenOnly.grid, hiddenOnly.notes)).toBe(false);
    expect(eraseCell(hiddenOnly, 5)).toBe(hiddenOnly);
    // toggleAllNotes sees 0 visible notes -> fills legal candidates instead of getting stuck clearing hidden bits
    const toggledFill = toggleAllNotes(hiddenOnly);
    expect(hasAnyVisibleNotes(toggledFill.grid, toggledFill.notes)).toBe(true);

    // 10. clearAllNotes clears hidden notes too so erasing placed digits never resurrects cleared notes
    const cleared = clearAllNotes(placed4);
    const erasedAfterClear = eraseCell(cleared, 2);
    expect(hasAnyVisibleNotes(erasedAfterClear.grid, erasedAfterClear.notes)).toBe(false);
    expect(erasedAfterClear.notes.every((m) => m === 0)).toBe(true);
  });

  it('toggles all candidates in one click: fills when empty, clears all when any note exists, and supports Undo/Redo', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    expect(hasAnyNotes(state.notes)).toBe(false);

    // First click fills all legal candidates
    state = toggleAllNotes(state);
    expect(hasAnyNotes(state.notes)).toBe(true);
    expect(state.undoStack.length).toBe(1);

    // Even after placing digits and manually eliminating a candidate, one click clears all notes directly
    state = placeDigit(state, 2, 4);
    state = toggleNote(state, 3, 6);
    expect(hasAnyNotes(state.notes)).toBe(true);

    const beforeClear = state;
    state = toggleAllNotes(state);
    expect(hasAnyNotes(state.notes)).toBe(false);
    expect(state.notes.every((mask) => mask === 0)).toBe(true);

    // Undo restores the exact notes before clearing; Redo clears again
    const restored = undo(state);
    expect(Array.from(restored.notes)).toEqual(Array.from(beforeClear.notes));
    const clearedAgain = redo(restored);
    expect(hasAnyNotes(clearedAgain.notes)).toBe(false);

    // clearAllNotes on already-empty notes is a no-op
    const noop = clearAllNotes(clearedAgain);
    expect(noop).toBe(clearedAgain);

    // Partial manual notes also clear directly in one click
    let partial = toggleNote(clearedAgain, 3, 6);
    expect(hasAnyNotes(partial.notes)).toBe(true);
    partial = toggleAllNotes(partial);
    expect(hasAnyNotes(partial.notes)).toBe(false);
  });

  it('supports full Undo / Redo across place, erase, notes, fillLegalNotes, and hints', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    const initialGrid = gridToString(state.grid);

    state = placeDigit(state, 2, 4);
    state = toggleNote(state, 3, 6);
    state = eraseCell(state, 2);
    state = fillLegalNotes(state);
    state = requestStepHint(state);
    state = applyActiveHint(state);

    expect(state.undoStack.length).toBe(5);
    expect(state.redoStack.length).toBe(0);

    // Undo all 5 actions back to initial state
    for (let i = 0; i < 5; i++) {
      state = undo(state);
    }
    expect(gridToString(state.grid)).toBe(initialGrid);
    expect(state.undoStack.length).toBe(0);
    expect(state.redoStack.length).toBe(5);

    // Redo 3 steps and then make a new move -> redoStack clears
    state = redo(state);
    expect(state.grid[2]).toBe(4);
    state = redo(state);
    expect(state.notes[3]).toBe(DIGIT_BIT[6]);
    state = placeDigit(state, 3, 2);
    expect(state.redoStack.length).toBe(0);
  });

  it('switches cleanly between conflict-only and solution-comparison error modes', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    // Cell 2 (R1C3): true digit is 4. Digit 2 is wrong vs solution, NOT a row/col/box conflict!
    expect(state.solution[2]).toBe(4);
    state = placeDigit(state, 2, 2);

    // In 'conflict' mode: 2 in R1C3 does not duplicate any peer -> 0 highlighted errors
    expect(state.errorMode).toBe('conflict');
    expect(getErrorCells(state).size).toBe(0);

    // Switch to 'solution' mode -> immediately marks cell 2
    state = setErrorMode(state, 'solution');
    expect(Array.from(getErrorCells(state))).toEqual([2]);

    // Switch back to 'conflict' mode and enter duplicate '5' in cell 2 (conflicts with R1C1=5)
    state = setErrorMode(state, 'conflict');
    state = placeDigit(state, 2, 5);
    const conflicts = Array.from(getErrorCells(state)).sort((a, b) => a - b);
    expect(conflicts).toEqual([0, 2]);
  });

  it('preserves hidden manual notes when a step hint eliminates a different digit', () => {
    const entry: PackEntry = {
      puzzle: '900000100048700000000030000150004000600000900000050003214000008003000007000006000',
      maxTech: 'XYW',
      score: 236,
      flag: 'L',
    };
    const grid = '976000130348700000521030000150304000630000900480050003214073008863000007795006300';
    let state = createGameState(entry, { kind: 'pack', tier: 'hard', puzzleIndex: 0 });
    const r3c4 = 21;
    const r3c1 = 18;
    state = toggleNote(state, r3c4, 5);
    for (let cell = 0; cell < grid.length; cell++) {
      if (state.puzzle[cell] === 0 && grid[cell] !== '0') {
        state = placeDigit(state, cell, Number(grid[cell]) as Digit);
      }
    }
    expect(getCellVisibleNotes(state.grid, state.notes, r3c4)).toBe(0);
    state = requestStepHint(state);
    expect(state.activeHint).toMatchObject({
      mode: 'step',
      result: { step: { eliminations: expect.arrayContaining([{ cell: r3c4, digits: [8] }]) } },
    });
    state = applyActiveHint(state);
    expect(state.notes[r3c4]).toBe(DIGIT_BIT[5]);
    state = eraseCell(state, r3c1);
    expect(getCellVisibleNotes(state.grid, state.notes, r3c4)).toBe(DIGIT_BIT[5]);
  });

  it('advances multi-step elimination -> placement hints without infinite loops and keeps preview pure', () => {
    // Advance LOCKED_ENTRY to right before the first elimination step
    const full = humanSolve(LOCKED_ENTRY.puzzle, { recordSteps: true });
    const firstElimIdx = full.steps.findIndex((s) => s.placements.length === 0);
    expect(firstElimIdx).toBeGreaterThanOrEqual(0);

    let state = createGameState(LOCKED_ENTRY, { kind: 'pack', tier: 'medium', puzzleIndex: 0 });
    for (let i = 0; i < firstElimIdx; i++) {
      for (const p of full.steps[i]!.placements) {
        state = placeDigit(state, p.cell, p.digit);
      }
    }

    // 1. Previewing a single step must NOT mutate grid, notes, or hintCandidates
    const notesBeforePreview = new Uint16Array(state.notes);
    const gridBeforePreview = new Uint8Array(state.grid);
    const previewed = requestStepHint(state);
    expect(previewed.activeHint?.mode).toBe('step');
    if (previewed.activeHint?.mode === 'step') {
      expect(previewed.activeHint.result.status).toBe('step');
    }
    expect(previewed.grid).toEqual(gridBeforePreview);
    expect(previewed.notes).toEqual(notesBeforePreview);
    expect(previewed.hintCandidates).toBeNull();

    // 2. Previewing placement chain must ALSO NOT mutate grid, notes, or hintCandidates
    const chainPreview = requestPlacementHint(state);
    expect(chainPreview.activeHint?.mode).toBe('placement');
    if (chainPreview.activeHint?.mode === 'placement') {
      expect(chainPreview.activeHint.result.status).toBe('placement');
    }
    if (
      chainPreview.activeHint?.mode === 'placement' &&
      chainPreview.activeHint.result.status === 'placement'
    ) {
      expect(chainPreview.activeHint.result.eliminationSteps.length).toBeGreaterThan(0);
    }
    expect(chainPreview.grid).toEqual(gridBeforePreview);
    expect(chainPreview.notes).toEqual(notesBeforePreview);
    expect(chainPreview.hintCandidates).toBeNull();

    // Applying placement chain places the exact true digit and updates hintCandidates
    const afterChain = applyActiveHint(chainPreview);
    expect(afterChain.hintCandidates).not.toBeNull();
    if (
      chainPreview.activeHint?.mode === 'placement' &&
      chainPreview.activeHint.result.status === 'placement'
    ) {
      const { cell, digit } = chainPreview.activeHint.result.placement;
      expect(afterChain.grid[cell]).toBe(digit);
      expect(digit).toBe(afterChain.solution[cell]);
    }

    // 3. Repeated step-by-step hints from elimination state MUST progress to placement without looping
    let stepState = state;
    let eliminationCount = 0;
    let reachedPlacement = false;
    const seenExplanations = new Set<string>();

    for (let iter = 0; iter < 30; iter++) {
      stepState = requestStepHint(stepState);
      expect(stepState.activeHint?.mode).toBe('step');
      if (stepState.activeHint?.mode !== 'step') break;
      const res = stepState.activeHint.result;
      expect(res.status).toBe('step');
      if (res.status !== 'step') break;

      // Never repeat the exact same elimination step
      expect(seenExplanations.has(res.step.explanation)).toBe(false);
      seenExplanations.add(res.step.explanation);

      if (res.step.placements.length > 0) {
        reachedPlacement = true;
        stepState = applyActiveHint(stepState);
        const p = res.step.placements[0]!;
        expect(stepState.grid[p.cell]).toBe(p.digit);
        expect(p.digit).toBe(stepState.solution[p.cell]);
        break;
      } else {
        eliminationCount++;
        stepState = applyActiveHint(stepState);
        expect(stepState.hintCandidates).not.toBeNull();
      }
    }

    expect(eliminationCount).toBeGreaterThan(0);
    expect(reachedPlacement).toBe(true);
  });

  it('reports conflict, contradiction, and stuck hints accurately', () => {
    // Conflict: place duplicate 5 at cell 2 (R1C3 conflicts with R1C1=5)
    let conflictState = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    conflictState = placeDigit(conflictState, 2, 5);
    conflictState = requestStepHint(conflictState);
    expect(conflictState.activeHint?.mode).toBe('step');
    if (conflictState.activeHint?.mode === 'step') {
      expect(conflictState.activeHint.result.status).toBe('conflict');
      if (conflictState.activeHint.result.status === 'conflict') {
        expect(conflictState.activeHint.result.conflictCells).toEqual([0, 2]);
      }
    }

    // Contradiction: build a board where R1C1 has 0 legal candidates without duplicate conflict
    const contraEntry: PackEntry = {
      puzzle: '012345678' + '0'.repeat(72),
      maxTech: 'NS',
      score: 1,
      flag: 'G',
    };
    const validForContradiction = createGameState(
      EASY_ENTRY,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
    );
    // Construct a contradiction state by filling cell 10/19 etc. or using direct test grid
    const contraGrid = new Uint8Array(81);
    for (let c = 1; c < 9; c++) contraGrid[c] = c; // R1 has 1..8
    contraGrid[9] = 9; // R2C1 = 9 -> R1C1 has 0 candidates, no duplicate conflicts
    const contraState = {
      ...validForContradiction,
      grid: contraGrid,
      hintCandidates: null,
    };
    const contraHinted = requestStepHint(contraState);
    expect(contraHinted.activeHint?.mode).toBe('step');
    if (contraHinted.activeHint?.mode === 'step') {
      expect(contraHinted.activeHint.result.status).toBe('contradiction');
      if (contraHinted.activeHint.result.status === 'contradiction') {
        expect(contraHinted.activeHint.result.contradictionCells).toEqual([0]);
      }
    }
    expect(contraEntry.flag).toBe('G');

    // Stuck: GUESS_ENTRY at stall point -> returns 'stuck', and fallback fills a solution cell
    const stalled = humanSolve(GUESS_ENTRY.puzzle, { recordSteps: false });
    expect(stalled.requiresGuess).toBe(true);
    let stuckState = createGameState(GUESS_ENTRY, { kind: 'pack', tier: 'clue17', puzzleIndex: 0 });
    stuckState = {
      ...stuckState,
      grid: new Uint8Array(stalled.finalGrid),
      hintCandidates: new Uint16Array(stalled.finalCandidates),
    };
    stuckState = requestStepHint(stuckState);
    expect(stuckState.activeHint?.mode).toBe('step');
    if (stuckState.activeHint?.mode === 'step') {
      expect(stuckState.activeHint.result.status).toBe('stuck');
    }

    const revealed = applySolutionFallbackHint(stuckState);
    expect(revealed.hintsUsed).toBe(1);
    const revealedCell = revealed.selectedCell!;
    expect(revealed.grid[revealedCell]).toBe(revealed.solution[revealedCell]);
  });

  it('tracks remaining digit counts, persistence serialization, stats, daily streaks, and played dedup', () => {
    // Remaining digit counts & win detection
    const nearWinStr =
      '534678912672195348198342567859761423426853791713924856961537284287419635345286170';
    const nearWinEntry: PackEntry = {
      puzzle: nearWinStr,
      maxTech: 'NS',
      score: 1,
      flag: 'L',
    };
    let state = createGameState(nearWinEntry, {
      kind: 'daily',
      tier: 'easy',
      puzzleIndex: 7,
      dateKey: '2026-12-12',
    });
    expect(getRemainingDigitCounts(state.grid)[9]).toBe(1);
    expect(getRemainingDigitCounts(state.grid)[1]).toBe(0);

    state = tickTimer(state, 42);
    const roundTrip = deserializeGameState(serializeGameState(state));
    expect(roundTrip).not.toBeNull();
    expect(roundTrip!.elapsedSec).toBe(42);
    expect(gridToString(roundTrip!.grid)).toBe(nearWinStr);

    // Complete the final cell -> won and clears selection/locked digit cleanly!
    state = setInputMode(state, 'digit-first');
    state = pressDigit(state, 9 as Digit);
    expect(state.activeDigit).toBe(9);
    state = tapCell(state, 80);
    expect(state.status).toBe('won');
    expect(state.selectedCell).toBeNull();
    expect(state.activeDigit).toBeNull();

    // Tapping a cell on a won board toggles inspection highlight on and off
    const inspected = tapCell(state, 0);
    expect(inspected.selectedCell).toBe(0);
    expect(inspected.activeDigit).toBeNull();
    const cleared = tapCell(inspected, 0);
    expect(cleared.selectedCell).toBeNull();

    let stats = createEmptyPlayerStats();
    const rec1 = recordGameWin(stats, state, '2026-12-12');
    stats = rec1.stats;
    expect(rec1.isNewBest).toBe(true);
    expect(stats.tiers.easy.completedCount).toBe(1);
    expect(stats.tiers.easy.bestTimeSec).toBe(42);
    expect(stats.tiers.easy.mistakeFreeCount).toBe(1);
    expect(stats.daily.currentStreak).toBe(1);
    expect(stats.daily.bestStreak).toBe(1);

    // Replaying an already-completed daily date must not double-count tier stats or overwrite best time
    const fasterDailyReplay = { ...state, elapsedSec: 5, statsRecorded: false };
    const recReplay = recordGameWin(stats, fasterDailyReplay, '2026-12-12');
    expect(recReplay.isNewBest).toBe(false);
    expect(recReplay.stats).toBe(stats);
    expect(recReplay.stats.tiers.easy.completedCount).toBe(1);
    expect(recReplay.stats.tiers.easy.bestTimeSec).toBe(42);

    // After resetting stats mid-game, winning the daily date records normally
    const recAfterReset = recordGameWin(createEmptyPlayerStats(), fasterDailyReplay, '2026-12-12');
    expect(recAfterReset.isNewBest).toBe(true);
    expect(recAfterReset.stats.tiers.easy.completedCount).toBe(1);
    expect(recAfterReset.stats.tiers.easy.bestTimeSec).toBe(5);
    expect(recAfterReset.stats.daily.completedDates).toEqual(['2026-12-12']);

    // Multi-day streak math
    const streaks = computeDailyStreaks(
      ['2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12'],
      '2026-12-12',
    );
    expect(streaks.currentStreak).toBe(3);
    expect(streaks.bestStreak).toBe(3);

    // Played index deduplication & wrap-around
    const p1 = pickNextUnplayedIndex(3, []);
    expect(p1.wrapped).toBe(false);
    const p2 = pickNextUnplayedIndex(3, p1.nextPlayed);
    expect(p2.wrapped).toBe(false);
    const p3 = pickNextUnplayedIndex(3, p2.nextPlayed);
    expect(p3.wrapped).toBe(false);
    expect(new Set([p1.index, p2.index, p3.index]).size).toBe(3);
    const p4 = pickNextUnplayedIndex(3, p3.nextPlayed, p3.index);
    expect(p4.wrapped).toBe(true);
    expect(p4.index).not.toBe(p3.index);
    expect(p4.nextPlayed).toEqual([p4.index]);

    // Single-puzzle pack also reports wrapped=true once exhausted
    const single1 = pickNextUnplayedIndex(1, []);
    expect(single1).toEqual({ index: 0, nextPlayed: [0], wrapped: false });
    const single2 = pickNextUnplayedIndex(1, single1.nextPlayed, 0);
    expect(single2).toEqual({ index: 0, nextPlayed: [0], wrapped: true });
  });

  it('recomputes daily currentStreak in real time and resets to 0 after missed days', async () => {
    const staleRaw = {
      daily: {
        completedDates: ['2026-12-11', '2026-12-09', '2026-12-10', '2026-12-10'],
        currentStreak: 3,
        bestStreak: 3,
        totalCompleted: 3,
      },
    };

    // On 2026-12-12 (yesterday was completed), 3-day streak is still alive
    const stillAlive = normalizePlayerStats(staleRaw, '2026-12-12');
    expect(stillAlive.daily.completedDates).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(stillAlive.daily.currentStreak).toBe(3);
    expect(stillAlive.daily.bestStreak).toBe(3);
    expect(stillAlive.daily.totalCompleted).toBe(3);

    // On 2026-12-13 (missed 2026-12-12), stale currentStreak=3 must auto-reset to 0 while keeping bestStreak=3
    const broken = normalizePlayerStats(staleRaw, '2026-12-13');
    expect(broken.daily.currentStreak).toBe(0);
    expect(broken.daily.bestStreak).toBe(3);
    expect(broken.daily.totalCompleted).toBe(3);

    // Verify loadStats(storage, todayDateKey) also recomputes live across days
    const storage = new MemoryStorageAdapter();
    await saveStats(storage, stillAlive);

    const loadedSameDay = await loadStats(storage, '2026-12-12');
    expect(loadedSameDay.daily.currentStreak).toBe(3);

    const loadedAfterGap = await loadStats(storage, '2026-12-14');
    expect(loadedAfterGap.daily.currentStreak).toBe(0);
    expect(loadedAfterGap.daily.bestStreak).toBe(3);
  });

  it('rejects corrupted/legacy saves and sanitizes malformed stats without throwing', () => {
    const baseState = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    const validRaw = serializeGameState(baseState);

    // Legacy version or missing/invalid source/entry => null
    expect(deserializeGameState({ ...validRaw, version: 0 })).toBeNull();
    expect(
      deserializeGameState({
        ...validRaw,
        source: { kind: 'pack', tier: 'extreme', puzzleIndex: 0 },
      }),
    ).toBeNull();
    expect(
      deserializeGameState({
        ...validRaw,
        source: { kind: 'daily', tier: 'easy', puzzleIndex: 0, dateKey: 'not-a-date' },
      }),
    ).toBeNull();
    expect(
      deserializeGameState({
        ...validRaw,
        entry: { ...validRaw.entry, maxTech: 'BOGUS' },
      }),
    ).toBeNull();
    expect(
      deserializeGameState({
        ...validRaw,
        entry: { ...validRaw.entry, flag: 'G', maxTech: 'NS' },
      }),
    ).toBeNull();

    // Out-of-range selectedCell/activeDigit & broken undo snapshot entries are sanitized safely
    const sanitized = deserializeGameState({
      ...validRaw,
      selectedCell: 999,
      activeDigit: 42,
      elapsedSec: -10,
      undoStack: [null, { grid: 'bad', notes: [] }],
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized!.selectedCell).toBeNull();
    expect(sanitized!.activeDigit).toBeNull();
    expect(sanitized!.elapsedSec).toBe(0);
    expect(sanitized!.undoStack).toEqual([]);

    // Malformed completedDates (including invalid calendar dates like 2026-02-30) never throw
    const cleanedStats = normalizePlayerStats(
      {
        daily: {
          completedDates: ['2026-12-12', 'bad-date', '2026-02-30', '2026-12-11'] as string[],
          currentStreak: -5,
          bestStreak: Number.NaN,
          totalCompleted: 99,
        },
        tiers: {
          easy: {
            completedCount: -3,
            bestTimeSec: -1,
            totalTimeSec: Number.POSITIVE_INFINITY,
            mistakeFreeCount: 2,
            noHintCount: 1,
          },
        } as unknown as ReturnType<typeof createEmptyPlayerStats>['tiers'],
      },
      '2026-12-12',
    );
    expect(cleanedStats.daily.completedDates).toEqual(['2026-12-11', '2026-12-12']);
    expect(cleanedStats.daily.currentStreak).toBe(2);
    expect(cleanedStats.tiers.easy.completedCount).toBe(0);
    expect(cleanedStats.tiers.easy.bestTimeSec).toBeNull();
    expect(cleanedStats.tiers.easy.totalTimeSec).toBe(0);
  });

  it('preserves statsRecorded when restarting an already-won game', () => {
    const playing = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    expect(restartGame(playing).statsRecorded).toBe(false);

    const wonAndRecorded = { ...playing, status: 'won' as const, statsRecorded: true };
    const replayed = restartGame(wonAndRecorded);
    expect(replayed.status).toBe('playing');
    expect(replayed.elapsedSec).toBe(0);
    expect(replayed.statsRecorded).toBe(true);
  });

  it('defaults theme to auto (eyecare on light system, dark on dark system) and persists all modes', async () => {
    expect(DEFAULT_SETTINGS.theme).toBe('auto');
    expect(resolveTheme('auto', false)).toBe('eyecare');
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('eyecare', true)).toBe('eyecare');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');

    expect(isThemeMode('auto')).toBe(true);
    expect(isThemeMode('eyecare')).toBe(true);
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('sepia')).toBe(false);

    const storage = new MemoryStorageAdapter();
    expect((await loadSettings(storage)).theme).toBe('auto');

    for (const theme of ['auto', 'eyecare', 'dark', 'light'] as const) {
      await saveSettings(storage, { ...DEFAULT_SETTINGS, theme });
      expect((await loadSettings(storage)).theme).toBe(theme);
    }

    await storage.set('settings:v1', { theme: 'unknown-theme' });
    expect((await loadSettings(storage)).theme).toBe('auto');
  });

  it('parses/compares settings and merges concurrent stats safely via saveMergedStats', async () => {
    expect(parseGameSettings(null)).toBeNull();
    expect(parseGameSettings({})).toBeNull();
    expect(parseGameSettings([])).toBeNull();
    expect(
      parseGameSettings({ theme: 'dark', inputMode: 'digit-first', errorMode: 'solution' }),
    ).toEqual({
      theme: 'dark',
      inputMode: 'digit-first',
      errorMode: 'solution',
    });
    expect(
      areSettingsEqual(
        { theme: 'auto', inputMode: 'cell-first', errorMode: 'conflict' },
        { theme: 'auto', inputMode: 'cell-first', errorMode: 'conflict' },
      ),
    ).toBe(true);
    expect(
      areSettingsEqual(
        { theme: 'auto', inputMode: 'cell-first', errorMode: 'conflict' },
        { theme: 'dark', inputMode: 'cell-first', errorMode: 'conflict' },
      ),
    ).toBe(false);

    const storage = new MemoryStorageAdapter();
    const remoteStats = normalizePlayerStats(
      {
        tiers: {
          ...createEmptyPlayerStats().tiers,
          easy: {
            completedCount: 5,
            bestTimeSec: 70,
            totalTimeSec: 600,
            mistakeFreeCount: 4,
            noHintCount: 5,
          },
        },
        daily: {
          completedDates: ['2026-12-12'],
          currentStreak: 1,
          bestStreak: 1,
          totalCompleted: 1,
        },
      },
      '2026-12-13',
    );
    await saveStats(storage, remoteStats);

    // Local device with stale memory wins a medium puzzle + today's daily
    const localStats = normalizePlayerStats(
      {
        tiers: {
          ...createEmptyPlayerStats().tiers,
          easy: {
            completedCount: 3,
            bestTimeSec: 90,
            totalTimeSec: 400,
            mistakeFreeCount: 2,
            noHintCount: 3,
          },
          medium: {
            completedCount: 1,
            bestTimeSec: 180,
            totalTimeSec: 180,
            mistakeFreeCount: 1,
            noHintCount: 1,
          },
        },
        daily: {
          completedDates: ['2026-12-13'],
          currentStreak: 1,
          bestStreak: 1,
          totalCompleted: 1,
        },
      },
      '2026-12-13',
    );

    const persisted = await saveMergedStats(storage, localStats, '2026-12-13');
    expect(persisted.tiers.easy.completedCount).toBe(5);
    expect(persisted.tiers.easy.bestTimeSec).toBe(70);
    expect(persisted.tiers.medium.completedCount).toBe(1);
    expect(persisted.daily.completedDates).toEqual(['2026-12-12', '2026-12-13']);
    expect(persisted.daily.currentStreak).toBe(2);
    expect(arePlayerStatsEqual(persisted, await loadStats(storage, '2026-12-13'))).toBe(true);
    expect(arePlayerStatsEqual(persisted, localStats)).toBe(false);
  });

  it('derives victory origin cell and contextual honor summary across pack, record, and daily wins', () => {
    const nearWinStr =
      '534678912672195348198342567859761423426853791713924856961537284287419635345286170';
    const mediumEntry: PackEntry = {
      puzzle: nearWinStr,
      maxTech: 'LOCKED',
      score: 120,
      flag: 'L',
    };

    let packGame = createGameState(mediumEntry, { kind: 'pack', tier: 'medium', puzzleIndex: 11 });
    packGame = tickTimer(packGame, 374); // 06:14
    packGame = placeDigit(packGame, 80, 9 as Digit);
    expect(packGame.status).toBe('won');
    expect(findWinOriginCell(packGame)).toBe(80);

    const baseStats = createEmptyPlayerStats();
    const statsWithMedium = {
      ...baseStats,
      tiers: {
        ...baseStats.tiers,
        medium: {
          completedCount: 12,
          bestTimeSec: 292,
          totalTimeSec: 5400,
          mistakeFreeCount: 8,
          noHintCount: 10,
        },
      },
      daily: {
        completedDates: ['2026-12-12', '2026-12-13'],
        currentStreak: 5,
        bestStreak: 12,
        totalCompleted: 18,
      },
    };

    // Clean solve beating tier average
    const cleanSummary = buildWinSummary(packGame, statsWithMedium, {
      isNewBest: false,
      previousBestSec: 292,
      previousAvgSec: 452, // 01:18 slower than 374s
      previousStreak: 5,
      isFirstDailyWinToday: false,
      isFirstClue17Win: false,
      previousTotalWins: 11,
    });
    expect(cleanSummary.tier).toBe('highlight');
    expect(cleanSummary.headline).toBe('完美手推！');
    expect(cleanSummary.subtitle).toContain('进阶 #12');
    expect(cleanSummary.subtitle).toContain('L3 区块排除');
    expect(cleanSummary.nextLabel).toBe('下一题');
    expect(cleanSummary.chips).toEqual([
      { tone: 'gold', text: '比本难度平均快 01:18' },
      { tone: 'green', text: '零失误 · 无提示' },
    ]);

    // New personal best breaking previous record
    const recordGame = { ...packGame, elapsedSec: 248 };
    const recordSummary = buildWinSummary(recordGame, statsWithMedium, {
      isNewBest: true,
      previousBestSec: 292,
      previousAvgSec: 452,
      previousStreak: 5,
      isFirstDailyWinToday: false,
      isFirstClue17Win: false,
      previousTotalWins: 11,
    });
    expect(recordSummary.tier).toBe('highlight');
    expect(recordSummary.headline).toBe('刷新最快纪录！');
    expect(recordSummary.chips).toEqual([
      { tone: 'gold', text: '新纪录 · 快 44 秒' },
      { tone: 'green', text: '零失误 · 无提示' },
    ]);

    // Daily challenge win
    const dailyGame = {
      ...packGame,
      source: { kind: 'daily' as const, tier: 'medium' as const, puzzleIndex: 11, dateKey: '2026-12-13' },
      hintsUsed: 1,
    };
    const dailySummary = buildWinSummary(dailyGame, statsWithMedium, {
      isNewBest: false,
      previousBestSec: 292,
      previousAvgSec: 452,
      previousStreak: 4,
      isFirstDailyWinToday: true,
      isFirstClue17Win: false,
      previousTotalWins: 11,
    });
    expect(dailySummary.tier).toBe('highlight');
    expect(dailySummary.headline).toBe('今日打卡完成！');
    expect(dailySummary.subtitle).toContain('每日 #13 · 进阶');
    expect(dailySummary.nextLabel).toBe('开始进阶新局');
    expect(dailySummary.streakFlip).toEqual({ from: 4, to: 5 });
    expect(dailySummary.chips).toEqual([{ tone: 'green', text: '进阶第 12 胜' }]);
  });

  it('guards logical hints against non-conflicting wrong entries while preserving contradiction reporting', () => {
    let state = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 0 });
    // Cell 2 (R1C3): solution is 4; digit 2 is wrong vs solution without creating a rule conflict
    expect(state.solution[2]).toBe(4);
    state = placeDigit(state, 2, 2);

    const stepHinted = requestStepHint(state);
    expect(stepHinted.activeHint).toEqual({
      mode: 'wrong-entries',
      wrongCells: [2],
    });
    // Applying a wrong-entries hint is strictly a no-op
    expect(applyActiveHint(stepHinted)).toBe(stepHinted);

    const placementHinted = requestPlacementHint(state);
    expect(placementHinted.activeHint).toEqual({
      mode: 'wrong-entries',
      wrongCells: [2],
    });
    expect(applyActiveHint(placementHinted)).toBe(placementHinted);

    // Direct contradiction still reports 'contradiction' before wrong-entries guard
    const contraGrid = new Uint8Array(81);
    for (let c = 1; c < 9; c++) contraGrid[c] = c;
    contraGrid[9] = 9;
    const contraStep = requestStepHint({ ...state, grid: contraGrid, hintCandidates: null });
    expect(contraStep.activeHint?.mode).toBe('step');
    if (contraStep.activeHint?.mode === 'step') {
      expect(contraStep.activeHint.result.status).toBe('contradiction');
    }
    const contraPlacement = requestPlacementHint({ ...state, grid: contraGrid, hintCandidates: null });
    expect(contraPlacement.activeHint?.mode).toBe('placement');
    if (contraPlacement.activeHint?.mode === 'placement') {
      expect(contraPlacement.activeHint.result.status).toBe('contradiction');
    }
  });

  it('clamps tier stats invariants in normalizePlayerStats while preserving historical daily bestStreak', () => {
    const normalized = normalizePlayerStats(
      {
        tiers: {
          easy: {
            completedCount: 3,
            bestTimeSec: 50,
            totalTimeSec: 210,
            mistakeFreeCount: 9,
            noHintCount: 7,
          },
          medium: {
            completedCount: 0,
            bestTimeSec: 88,
            totalTimeSec: 400,
            mistakeFreeCount: 2,
            noHintCount: 1,
          },
          hard: createEmptyPlayerStats().tiers.hard,
          clue17: createEmptyPlayerStats().tiers.clue17,
        },
        daily: {
          completedDates: ['2026-12-12', '2026-12-13'],
          currentStreak: 2,
          bestStreak: 6,
          totalCompleted: 2,
        },
      },
      '2026-12-13',
    );

    expect(normalized.tiers.easy).toEqual({
      completedCount: 3,
      bestTimeSec: 50,
      totalTimeSec: 210,
      mistakeFreeCount: 3,
      noHintCount: 3,
    });
    expect(normalized.tiers.medium).toEqual({
      completedCount: 0,
      bestTimeSec: null,
      totalTimeSec: 0,
      mistakeFreeCount: 0,
      noHintCount: 0,
    });
    expect(normalized.daily.bestStreak).toBe(6);
  });

  it('rejects all-invalid settings enums in parseGameSettings while keeping forward-compatible fallback', () => {
    expect(
      parseGameSettings({ theme: 'bogus', inputMode: 'invalid', errorMode: 'invalid' }),
    ).toBeNull();
    expect(parseGameSettings({ theme: 'unknown-theme' })).toBeNull();
    expect(parseGameSettings({ inputMode: 'voice' })).toBeNull();
    expect(parseGameSettings({ errorMode: 'strict' })).toBeNull();

    // At least one valid field preserves lenient fallback for unknown/future enum values
    expect(
      parseGameSettings({ theme: 'future-theme', inputMode: 'digit-first', errorMode: 'future' }),
    ).toEqual({
      theme: 'auto',
      inputMode: 'digit-first',
      errorMode: 'conflict',
    });
    expect(parseGameSettings({ theme: 'dark', errorMode: 'future' })).toEqual({
      theme: 'dark',
      inputMode: 'cell-first',
      errorMode: 'conflict',
    });
  });

  it('persists daily in-progress and completed snapshots independently from pack games', async () => {
    const storage = new MemoryStorageAdapter();
    const dateKey = '2026-12-15';

    // Start daily game, place one cell, tick timer
    let daily = createGameState(EASY_ENTRY, {
      kind: 'daily',
      tier: 'easy',
      puzzleIndex: 0,
      dateKey,
    });
    const firstEmpty = daily.puzzle.findIndex((v) => v === 0);
    expect(firstEmpty).toBeGreaterThanOrEqual(0);
    daily = placeDigit(daily, firstEmpty, daily.solution[firstEmpty]! as Digit);
    daily = tickTimer(daily, 42);
    await saveGameState(storage, daily);

    // Switch to a regular pack game (overwriting KEY_GAME)
    const packGame = createGameState(EASY_ENTRY, { kind: 'pack', tier: 'easy', puzzleIndex: 1 });
    await saveGameState(storage, packGame);

    // KEY_GAME now holds the pack game, while daily snapshot still preserves in-progress daily state
    const activeLoaded = await loadGameState(storage);
    expect(activeLoaded?.source.kind).toBe('pack');

    const restoredPlaying = await loadDailyGameState(storage, dateKey);
    expect(restoredPlaying).not.toBeNull();
    expect(restoredPlaying!.source).toEqual(daily.source);
    expect(restoredPlaying!.status).toBe('playing');
    expect(restoredPlaying!.elapsedSec).toBe(42);
    expect(restoredPlaying!.grid[firstEmpty]).toBe(daily.solution[firstEmpty]);

    // A different day must not reuse yesterday's daily snapshot
    expect(await loadDailyGameState(storage, '2026-12-16')).toBeNull();

    // Completed daily state is also preserved separately after switching back to a pack game
    const completedDaily: typeof daily = {
      ...createCompletedGameState(daily),
      elapsedSec: 125,
      mistakes: 1,
      hintsUsed: 2,
    };
    await saveDailyGameState(storage, completedDaily);
    await saveGameState(storage, packGame);

    const restoredWon = await loadDailyGameState(storage, dateKey);
    expect(restoredWon).not.toBeNull();
    expect(restoredWon!.status).toBe('won');
    expect(restoredWon!.statsRecorded).toBe(true);
    expect(restoredWon!.elapsedSec).toBe(125);
    expect(restoredWon!.mistakes).toBe(1);
    expect(restoredWon!.hintsUsed).toBe(2);
    expect(gridToString(restoredWon!.grid)).toBe(gridToString(daily.solution));
    expect(restoredWon!.selectedCell).toBeNull();
    expect(restoredWon!.activeDigit).toBeNull();

    // Clearing daily snapshot removes it cleanly
    await clearDailyGameState(storage);
    expect(await loadDailyGameState(storage, dateKey)).toBeNull();
  });
});
