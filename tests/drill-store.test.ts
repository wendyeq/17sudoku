import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  POPCOUNT_512,
  extractDrillEndgame,
  findBoardConflicts,
  findContradictionChainForCell,
} from '../src/core/index.ts';
import type { Digit, PackEntry } from '../src/core/types.ts';
import { SYNC_KEYS } from '../src/extension/chrome-storage.ts';
import { buildHintHighlights } from '../src/web/state/hint-highlights.ts';
import {
  applyDrillHintSolution,
  clearDrillScratch,
  createDrillState,
  createEmptyDrillStats,
  formatDrillGuideText,
  getDrillConflictCells,
  pickNextDrillEndgame,
  pressDrillDigit,
  recordDrillSolve,
  requestDrillHint,
  setDrillChainStep,
  setDrillInputMode,
  setDrillSelectedCell,
  stepDrillChain,
  submitDrillDigit,
  toggleDrillScratchMode,
  undoDrillScratch,
} from '../src/web/state/drill-store.ts';
import {
  DEFAULT_SETTINGS,
  applyActiveHint,
  createGameState,
  parseGameSettings,
  requestStepHint,
  resolveHighlightBivalue,
  resolveHintStyle,
  stepActiveChainHint,
} from '../src/web/state/game-store.ts';
import {
  KEY_DRILL_STATS,
  loadDrillStats,
  saveDrillStats,
} from '../src/web/state/persistence.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';

function loadPackEntries(filename: string, limit: number): PackEntry[] {
  const raw = fs
    .readFileSync(path.resolve(process.cwd(), 'public/packs', filename), 'utf8')
    .trim();
  return raw
    .split(/\r?\n/)
    .slice(0, limit)
    .map((line) => {
      const [puzzle, maxTech, score, flag] = line.split('|');
      return {
        puzzle: puzzle!,
        maxTech: maxTech as PackEntry['maxTech'],
        score: Number(score),
        flag: flag as PackEntry['flag'],
      };
    });
}

describe('drill store & chain-first hints', () => {
  const hardEntries = loadPackEntries('hard.txt', 20);
  const clue17Entries = loadPackEntries('clue17.txt', 20);

  it('initializes short vs clue17 drills with the right notes & highlight defaults', () => {
    const shortPick = pickNextDrillEndgame(hardEntries, 'short', 0);
    expect(shortPick).not.toBeNull();
    const shortDrill = createDrillState(shortPick!.endgame, 'short', shortPick!.puzzleIndex);
    expect(shortDrill.selectedCell).toBeNull();
    expect(shortDrill.highlightBivalue).toBe(true);
    expect(shortDrill.scratchMode).toBe(false);
    expect(shortDrill.notes).toEqual(shortPick!.endgame.candidates);
    expect(formatDrillGuideText(shortDrill)).toContain(
      `本题最短 ${shortPick!.endgame.chain.depth} 步`,
    );

    const bCell = shortPick!.endgame.bivalueCells[0]!;
    const selectedBivalue = setDrillSelectedCell(shortDrill, bCell);
    expect(formatDrillGuideText(selectedBivalue)).toContain('假设填');

    const multiCell = Array.from({ length: 81 }, (_, i) => i).find(
      (i) => shortPick!.endgame.grid[i] === 0 && POPCOUNT_512[shortPick!.endgame.candidates[i]!]! > 2,
    );
    if (multiCell !== undefined) {
      const selectedMulti = setDrillSelectedCell(shortDrill, multiCell);
      expect(formatDrillGuideText(selectedMulti)).toContain('非双值格');
    }

    const c17Pick = pickNextDrillEndgame(clue17Entries, 'clue17', 0);
    expect(c17Pick).not.toBeNull();
    const c17Drill = createDrillState(c17Pick!.endgame, 'clue17', c17Pick!.puzzleIndex);
    expect(c17Drill.selectedCell).toBeNull();
    expect(c17Drill.highlightBivalue).toBe(false);
    // In clue17 mode, only bivalue cells are pre-noted
    for (let i = 0; i < 81; i++) {
      if (c17Drill.notes[i] !== 0) {
        expect(POPCOUNT_512[c17Drill.notes[i]!]).toBe(2);
      }
    }
  });

  it('supports zero-penalty blue scratch hypothesis mode with conflict detection and Esc clear', () => {
    const picked = pickNextDrillEndgame(hardEntries, 'short', 0)!;
    let drill = createDrillState(picked.endgame, 'short', picked.puzzleIndex);
    const { startCell, assumedDigit, provenDigit } = picked.endgame.chain;

    drill = toggleDrillScratchMode(drill, true);
    expect(drill.scratchMode).toBe(true);

    // Placing the wrong (assumed) digit in scratch mode does NOT count as a formal attempt
    drill = submitDrillDigit(drill, startCell, assumedDigit);
    expect(drill.status).toBe('playing');
    expect(drill.attempts).toBe(0);
    expect(drill.grid[startCell]).toBe(0);
    expect(drill.scratchGrid[startCell]).toBe(assumedDigit);
    expect(drill.scratchOrder).toEqual([startCell]);

    // Placing the proven digit in scratch mode also stays in scratch without ending drill
    drill = submitDrillDigit(drill, startCell, provenDigit);
    expect(drill.status).toBe('playing');
    expect(drill.scratchGrid[startCell]).toBe(provenDigit);

    // Trigger a duplicate conflict in scratch mode against an existing peer digit
    const peerWithValue = picked.endgame.grid.findIndex(
      (v, idx) => v !== 0 && Math.floor(idx / 9) === Math.floor(startCell / 9),
    );
    if (peerWithValue >= 0) {
      const dupDigit = picked.endgame.grid[peerWithValue]! as Digit;
      drill = submitDrillDigit(drill, startCell, dupDigit);
      const conflicts = getDrillConflictCells(drill);
      expect(conflicts.has(startCell)).toBe(true);
      expect(conflicts.has(peerWithValue)).toBe(true);
    }

    // Undo and clear scratch cleanly
    drill = undoDrillScratch(drill);
    expect(drill.scratchOrder).toEqual([]);
    drill = submitDrillDigit(drill, startCell, assumedDigit);
    drill = clearDrillScratch(drill);
    expect(drill.scratchOrder).toEqual([]);
    expect(drill.scratchGrid[startCell]).toBe(0);
  });

  it('solves immediately on 1-step key falsification and tracks clean-hit streaks separately', async () => {
    const picked = pickNextDrillEndgame(hardEntries, 'short', 0)!;
    let drill = createDrillState(picked.endgame, 'short', picked.puzzleIndex);
    const { startCell, assumedDigit, provenDigit } = picked.endgame.chain;

    // Formal wrong attempt increments attempts but preserves clean board
    drill = submitDrillDigit(drill, startCell, assumedDigit);
    expect(drill.status).toBe('playing');
    expect(drill.attempts).toBe(1);
    expect(drill.wrongCell).toBe(startCell);
    expect(drill.wrongMessage).toBeTruthy();
    expect(drill.grid[startCell]).toBe(0);

    // Formal correct key cell immediately solves and opens replay chain
    drill = submitDrillDigit(drill, startCell, provenDigit);
    expect(drill.status).toBe('solved');
    expect(drill.grid[startCell]).toBe(provenDigit);
    expect(drill.activeChain).not.toBeNull();

    // Stats: attempts=1 => solved++, firstTrySolved unchanged, streak=0
    let stats = createEmptyDrillStats('2026-12-14');
    stats = recordDrillSolve(stats, drill, picked.nextCursor, '2026-12-14');
    expect(stats.todaySolved).toBe(1);
    expect(stats.totalSolved).toBe(1);
    expect(stats.firstTrySolved).toBe(0);
    expect(stats.currentStreak).toBe(0);

    // Second drill solved cleanly on first try => streak=1
    const picked2 = pickNextDrillEndgame(hardEntries, 'short', picked.nextCursor)!;
    let drill2 = createDrillState(picked2.endgame, 'short', picked2.puzzleIndex);
    drill2 = submitDrillDigit(drill2, picked2.endgame.chain.startCell, picked2.endgame.chain.provenDigit);
    stats = recordDrillSolve(stats, drill2, picked2.nextCursor, '2026-12-14');
    expect(stats.todaySolved).toBe(2);
    expect(stats.firstTrySolved).toBe(1);
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestStreak).toBe(1);

    // Persistence keeps drill stats strictly local (never in SYNC_KEYS)
    expect(SYNC_KEYS.has(KEY_DRILL_STATS)).toBe(false);
    const storage = new MemoryStorageAdapter();
    await saveDrillStats(storage, stats);
    const loadedSameDay = await loadDrillStats(storage, '2026-12-14');
    expect(loadedSameDay.todaySolved).toBe(2);
    expect(loadedSameDay.cursors.short).toBe(picked2.nextCursor);
    const loadedNextDay = await loadDrillStats(storage, '2026-12-15');
    expect(loadedNextDay.todaySolved).toBe(0);
    expect(loadedNextDay.totalSolved).toBe(2);
  });

  it('steps through drill hint replay and applies hint without clean-hit credit', () => {
    const picked = pickNextDrillEndgame(hardEntries, 'short', 0)!;
    let drill = createDrillState(picked.endgame, 'short', picked.puzzleIndex);

    drill = requestDrillHint(drill);
    expect(drill.usedHint).toBe(true);
    expect(drill.activeChain).not.toBeNull();
    const maxStep = drill.activeChain!.steps.length + 1;
    expect(drill.chainStepIndex).toBe(maxStep);

    drill = setDrillChainStep(drill, 0);
    expect(drill.chainStepIndex).toBe(0);
    drill = stepDrillChain(drill, 1);
    expect(drill.chainStepIndex).toBe(1);
    drill = stepDrillChain(drill, -5);
    expect(drill.chainStepIndex).toBe(0);

    drill = applyDrillHintSolution(drill);
    expect(drill.status).toBe('solved');
    expect(drill.usedHint).toBe(true);
    expect(drill.grid[picked.endgame.chain.startCell]).toBe(picked.endgame.chain.provenDigit);
  });

  it('defaults settings hintStyle to chain and supports main-game chain hint playback & apply', () => {
    expect(resolveHintStyle(DEFAULT_SETTINGS)).toBe('chain');
    expect(resolveHighlightBivalue(DEFAULT_SETTINGS)).toBe(false);

    const parsed = parseGameSettings({
      theme: 'dark',
      inputMode: 'cell-first',
      errorMode: 'conflict',
      hintStyle: 'classic',
      highlightBivalue: true,
    });
    expect(parsed).not.toBeNull();
    expect(resolveHintStyle(parsed!)).toBe('classic');
    expect(resolveHighlightBivalue(parsed!)).toBe(true);

    // Build a main GameState directly at a stalled hard board where a short chain exists
    const entry = hardEntries[0]!;
    const eg = extractDrillEndgame(entry.puzzle, 'short') ?? pickNextDrillEndgame(hardEntries, 'short', 0)!.endgame;
    let game = createGameState(entry, { kind: 'pack', tier: 'hard', puzzleIndex: 0 });
    game = {
      ...game,
      puzzle: new Uint8Array(eg.grid),
      grid: new Uint8Array(eg.grid),
      solution: new Uint8Array(eg.solution),
      hintCandidates: new Uint16Array(eg.candidates),
    };

    game = requestStepHint(game, 'chain');
    expect(game.activeHint?.mode).toBe('chain');
    if (game.activeHint?.mode !== 'chain') return;

    const { startCell, provenDigit, steps } = game.activeHint.chain;
    game = stepActiveChainHint(game, -1);
    expect(game.activeHint?.mode === 'chain' && game.activeHint.stepIndex).toBe(steps.length);

    const applied = applyActiveHint(game);
    expect(applied.grid[startCell]).toBe(provenDigit);
    expect(applied.hintsUsed).toBe(1);
    expect(applied.activeHint).toBeNull();
  });

  it('rejects non-bivalue and unprovable cells without penalizing attempts or mismatching replay chains', () => {
    const entries50 = loadPackEntries('hard.txt', 50);
    const picked = pickNextDrillEndgame(entries50, 'short', 0)!;
    let drill = createDrillState(picked.endgame, 'short', picked.puzzleIndex);

    // 1. Find a non-bivalue empty cell (3+ candidates) and submit its true solution digit
    const multiCandCell = picked.endgame.grid.findIndex(
      (v, idx) => v === 0 && POPCOUNT_512[picked.endgame.candidates[idx]!]! >= 3,
    );
    expect(multiCandCell).toBeGreaterThanOrEqual(0);
    const trueMultiDigit = picked.endgame.solution[multiCandCell]! as Digit;

    drill = submitDrillDigit(drill, multiCandCell, trueMultiDigit);
    expect(drill.status).toBe('playing');
    expect(drill.attempts).toBe(0);
    expect(drill.wrongMessage).toBeNull();
    expect(drill.guideMessage).toBeTruthy();
    expect(drill.activeChain).toBeNull();
    expect(drill.grid[multiCandCell]).toBe(0);

    // 2. Find a bivalue cell with no <=8-step short contradiction chain (if any across first 50)
    let foundUnprovableBivalue = false;
    for (let i = 0; i < entries50.length && !foundUnprovableBivalue; i++) {
      const eg = extractDrillEndgame(entries50[i]!.puzzle, 'short');
      if (!eg) continue;
      for (const bCell of eg.bivalueCells) {
        const ownChain = findContradictionChainForCell(eg.grid, bCell, {
          initialCandidates: eg.candidates,
          minDepth: 1,
          maxDepth: 8,
        });
        if (!ownChain) {
          let d = createDrillState(eg, 'short', i);
          d = submitDrillDigit(d, bCell, eg.solution[bCell]! as Digit);
          expect(d.status).toBe('playing');
          expect(d.attempts).toBe(0);
          expect(d.wrongMessage).toBeNull();
          expect(d.guideMessage).toBeTruthy();
          expect(d.activeChain).toBeNull();
          foundUnprovableBivalue = true;
          break;
        }
      }
    }
    expect(foundUnprovableBivalue).toBe(true);

    // 3. Submitting a provable bivalue cell solves AND its replay chain matches that exact cell
    const { startCell, provenDigit } = picked.endgame.chain;
    const solved = submitDrillDigit(drill, startCell, provenDigit);
    expect(solved.status).toBe('solved');
    expect(solved.activeChain).not.toBeNull();
    expect(solved.activeChain!.startCell).toBe(startCell);
    expect(solved.activeChain!.provenDigit).toBe(provenDigit);
  });

  it('retracts all hypothetical digits on the conclusion frame with zero board conflicts across 50 hard puzzles', () => {
    const entries50 = loadPackEntries('hard.txt', 50);
    let checked = 0;

    for (const entry of entries50) {
      const eg = extractDrillEndgame(entry.puzzle, 'short');
      if (!eg) continue;
      checked++;
      const { chain } = eg;

      // Conclusion frame: ONLY the proven placement shows; zero hypothetical digits or contradiction alerts
      const conclusion = buildHintHighlights(null, {
        chain,
        stepIndex: chain.steps.length + 1,
      });
      expect(conclusion.chainAssumeMap.size).toBe(0);
      expect(conclusion.chainStepMap.size).toBe(0);
      expect(conclusion.alertCells.size).toBe(0);
      expect(conclusion.placementMap.size).toBe(1);
      expect(conclusion.placementMap.get(chain.startCell)).toBe(chain.provenDigit);

      // Verify zero duplicate-digit conflicts when overlaying conclusion frame on the board
      const displayGrid = new Uint8Array(eg.grid);
      for (const [cell, digit] of conclusion.placementMap) {
        displayGrid[cell] = digit;
      }
      expect(findBoardConflicts(displayGrid)).toEqual([]);

      // Contradiction frame: shows assumed digit + deduced steps + contradiction cells, NO green conclusion
      const contraFrame = buildHintHighlights(null, {
        chain,
        stepIndex: chain.steps.length,
      });
      expect(contraFrame.placementMap.size).toBe(0);
      expect(contraFrame.chainAssumeMap.get(chain.startCell)).toBe(chain.assumedDigit);
      expect(contraFrame.chainStepMap.size).toBe(chain.depth);
      expect(contraFrame.alertCells.size).toBeGreaterThan(0);
    }

    expect(checked).toBeGreaterThanOrEqual(30);
  });

  it('clears selectedCell when pressing a digit in digit-first mode', () => {
    const picked = pickNextDrillEndgame(hardEntries, 'short', 0);
    expect(picked).not.toBeNull();
    let drill = createDrillState(picked!.endgame, 'short', picked!.puzzleIndex, 'digit-first');
    drill = setDrillSelectedCell(drill, picked!.endgame.chain.startCell);
    expect(drill.selectedCell).toBe(picked!.endgame.chain.startCell);

    drill = pressDrillDigit(drill, 8);
    expect(drill.activeDigit).toBe(8);
    expect(drill.selectedCell).toBeNull();

    drill = setDrillSelectedCell(drill, picked!.endgame.chain.startCell);
    drill = pressDrillDigit(drill, 8);
    expect(drill.activeDigit).toBeNull();
    expect(drill.selectedCell).toBeNull();

    drill = setDrillInputMode(drill, 'cell-first');
    expect(drill.inputMode).toBe('cell-first');
  });
});
