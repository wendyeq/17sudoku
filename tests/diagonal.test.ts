import { describe, expect, it } from 'vitest';
import {
  DIAGONAL_TIERS,
  DIAGONAL_TOPOLOGY,
  CLASSIC_TOPOLOGY,
  MAIN_DIAG_CELLS,
  ANTI_DIAG_CELLS,
  applyTransform,
  areVariantPeers,
  decodeDiagonalManifest,
  encodeDiagonalManifest,
  findBoardConflicts,
  findContradictionChain,
  generateDiagonalTransform,
  getNextHumanHint,
  getNextPlacementChain,
  getTopology,
  humanSolve,
  isDiagonalCell,
  isValidSolution,
  parsePuzzle,
  solveBitmask,
  type DiagonalManifest,
  type PackEntry,
  type SolveStep,
} from '../src/core/index.ts';
import {
  computeLegalCandidates,
  createEmptyPlayerStats,
  createGameStateWithSolution,
  fillLegalNotes,
  getCellVisibleNotes,
  getErrorCells,
  isCandidateLegalAtCell,
  mergePlayerStats,
  normalizePlayerStats,
  placeDigit,
  recordGameWin,
  restartGame,
  toggleNote,
} from '../src/web/state/board-state.ts';
import { computeSolution, requestPlacementHint, requestStepHint } from '../src/web/state/game-solver.ts';
import {
  KEY_ACTIVE_VARIANT,
  KEY_DIAGONAL_GAME,
  KEY_DIAGONAL_PLAYED,
  KEY_GAME,
  loadActiveVariant,
  loadDiagonalPlayedMap,
  loadGameState,
  saveActiveVariant,
  saveDiagonalPlayedMap,
  saveGameState,
} from '../src/web/state/persistence.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';
import { detectCompletedPulses } from '../src/web/utils/completion-pulse.ts';
import { buildWinSummary } from '../src/web/utils/win-summary.ts';
import { formatStepExplanationZh, formatStepTitle } from '../src/web/state/techniques.ts';
import { SYNC_KEYS } from '../src/extension/chrome-storage.ts';
import {
  applyProgressBackup,
  parseProgressBackup,
  serializeProgressBackup,
} from '../src/web/state/backup.ts';

// Valid classic solution that violates diagonal uniqueness (used to verify diagonal rejection)
const CLASSIC_ONLY_SOLUTION =
  '123456789456789123789123456231564897564897231897231564312645978645978312978312645';

// Real diagonal-hard puzzle: multiple classic solutions, unique diagonal logical solution
const DIAG_UNIQUE_CLASSIC_MULTI_PUZZLE =
  '000000907604500012050002400000000000000000000000000040009200000120007809506000000';

// A genuine Sudoku X puzzle solved quickly by our diagonal solver (generated dynamically in test or fixed)
function findVerifiedDiagSolution(): string {
  // Construct by solving empty grid with a deterministic seed pattern
  const empty = new Uint8Array(81);
  // Seed main diag 1..9 and anti diag compatible values
  const main = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = 0; i < 9; i++) {
    empty[MAIN_DIAG_CELLS[i]!] = main[i]!;
  }
  const res = solveBitmask(empty, 1, 'diagonal');
  expect(res.solutionString).not.toBeNull();
  return res.solutionString!;
}

describe('Diagonal Sudoku core topology', () => {
  it('precomputes exact unit counts, masks, boxFirstOrder, and peer counts (20 / 26 / 32)', () => {
    expect(CLASSIC_TOPOLOGY.unitCount).toBe(27);
    expect(CLASSIC_TOPOLOGY.allUnitsMask).toBe(0x7ffffff);
    expect(DIAGONAL_TOPOLOGY.unitCount).toBe(29);
    expect(DIAGONAL_TOPOLOGY.allUnitsMask).toBe(0x1fffffff);
    expect(getTopology('diagonal').boxFirstOrder.length).toBe(29);
    expect(new Set(DIAGONAL_TOPOLOGY.boxFirstOrder).size).toBe(29);
    expect(DIAGONAL_TOPOLOGY.boxFirstOrder.slice(27)).toEqual([27, 28]);

    // Non-diagonal cell (R1C2 = 1): 20 peers
    expect(DIAGONAL_TOPOLOGY.peers[1]!.length).toBe(20);
    expect(DIAGONAL_TOPOLOGY.peersCount[1]).toBe(20);
    // Main diagonal non-center cell (R1C1 = 0): 20 + 6 = 26 peers
    expect(DIAGONAL_TOPOLOGY.peers[0]!.length).toBe(26);
    expect(DIAGONAL_TOPOLOGY.peersCount[0]).toBe(26);
    // Anti-diagonal non-center cell (R1C9 = 8): 20 + 6 = 26 peers
    expect(DIAGONAL_TOPOLOGY.peers[8]!.length).toBe(26);
    expect(DIAGONAL_TOPOLOGY.peersCount[8]).toBe(26);
    // Center cell (R5C5 = 40): 20 + 6 + 6 = 32 peers
    expect(DIAGONAL_TOPOLOGY.peers[40]!.length).toBe(32);
    expect(DIAGONAL_TOPOLOGY.peersCount[40]).toBe(32);

    // Every classic peer count stays 20
    for (let i = 0; i < 81; i++) {
      expect(CLASSIC_TOPOLOGY.peers[i]!.length).toBe(20);
    }

    expect(isDiagonalCell(0)).toBe(true);
    expect(isDiagonalCell(8)).toBe(true);
    expect(isDiagonalCell(40)).toBe(true);
    expect(isDiagonalCell(1)).toBe(false);
    expect(areVariantPeers(0, 80, 'diagonal')).toBe(true);
    expect(areVariantPeers(0, 80, 'classic')).toBe(false);
    expect(areVariantPeers(8, 72, 'diagonal')).toBe(true);
    expect(areVariantPeers(8, 72, 'classic')).toBe(false);
  });

  it('rejects classic-only solutions and agrees across bit, human, and computeSolution on classic-multi/diagonal-unique puzzle', () => {
    expect(CLASSIC_ONLY_SOLUTION.length).toBe(81);
    expect(isValidSolution(CLASSIC_ONLY_SOLUTION, 'classic')).toBe(true);
    expect(isValidSolution(CLASSIC_ONLY_SOLUTION, 'diagonal')).toBe(false);

    const validDiag = findVerifiedDiagSolution();
    expect(isValidSolution(validDiag, 'classic')).toBe(true);
    expect(isValidSolution(validDiag, 'diagonal')).toBe(true);

    // Fixed regression puzzle: multiple solutions under classic, unique logical solution under diagonal
    expect(solveBitmask(DIAG_UNIQUE_CLASSIC_MULTI_PUZZLE, 2, 'classic').status).toBe('multiple');
    const bitRes = solveBitmask(DIAG_UNIQUE_CLASSIC_MULTI_PUZZLE, 2, 'diagonal');
    expect(bitRes.status).toBe('unique');
    const humanRes = humanSolve(DIAG_UNIQUE_CLASSIC_MULTI_PUZZLE, {
      variant: 'diagonal',
      recordSteps: false,
    });
    expect(humanRes.solved).toBe(true);
    expect(humanRes.flag).toBe('L');
    const computed = computeSolution(
      { puzzle: DIAG_UNIQUE_CLASSIC_MULTI_PUZZLE, maxTech: 'NT', score: 97, flag: 'L' },
      'diagonal',
    );
    expect(Array.from(humanRes.finalGrid).join('')).toBe(bitRes.solutionString);
    expect(Array.from(computed).join('')).toBe(bitRes.solutionString);
  });

  it('preserves diagonal validity under D4 dihedral transforms', () => {
    const sol = findVerifiedDiagSolution();
    for (let seed = 1; seed <= 20; seed++) {
      const tf = generateDiagonalTransform(seed);
      const transformed = applyTransform(sol, tf);
      expect(isValidSolution(transformed, 'diagonal')).toBe(true);
    }
  });

  it('detects diagonal conflicts and solves diagonal puzzles with human solver & bit solver', () => {
    const grid = new Uint8Array(81);
    grid[0] = 5;
    grid[80] = 5; // main diag duplicate
    expect(findBoardConflicts(grid, 'classic')).toEqual([]);
    expect(findBoardConflicts(grid, 'diagonal')).toEqual([0, 80]);

    const grid2 = new Uint8Array(81);
    grid2[8] = 7;
    grid2[72] = 7; // anti diag duplicate
    expect(findBoardConflicts(grid2, 'classic')).toEqual([]);
    expect(findBoardConflicts(grid2, 'diagonal')).toEqual([8, 72]);

    // Build a board with one empty cell on main diagonal solvable only by diagonal hidden/naked single
    const validDiag = findVerifiedDiagSolution();
    const puzzleArr = parsePuzzle(validDiag)!;
    // Remove 1 cell on main diagonal
    puzzleArr[40] = 0;
    const humanRes = humanSolve(puzzleArr, { variant: 'diagonal', recordSteps: true });
    expect(humanRes.solved).toBe(true);
    expect(humanRes.flag).toBe('L');

    // Verify diagonal HS_LINE explanation formats correctly in Chinese
    const step: SolveStep = {
      technique: 'HS_LINE',
      level: 2,
      weight: 3,
      unitType: 'diag',
      unitIndex: 0,
      focusCells: [40],
      digits: [5],
      placements: [{ cell: 40, digit: 5 }],
      eliminations: [],
      explanation: 'Hidden Single (Main Diagonal): R5C5 = 5',
    };
    expect(formatStepExplanationZh(step)).toContain('对角线摒除：在主对角线中');
    expect(formatStepTitle(step)).toBe('L2 · 对角线摒除 (Hidden Single (Diagonal))');
    expect(formatStepTitle({ ...step, unitType: 'row' })).toContain('行列摒除');
    const antiDiagZh = formatStepExplanationZh({
      technique: 'HS_LINE',
      level: 2,
      weight: 3,
      unitType: 'diag',
      unitIndex: 1,
      focusCells: [24],
      digits: [3],
      placements: [{ cell: 24, digit: 3 }],
      eliminations: [],
      explanation: 'Hidden Single (Anti-Diagonal): R3C7 = 3',
    });
    expect(antiDiagZh).toContain('对角线摒除：在副对角线中');
  });

  it('finds hidden single in diagonal unit via boxFirstOrder in forcing-chain', () => {
    const validDiag = findVerifiedDiagSolution();
    const grid = parsePuzzle(validDiag)!;
    // Remove 2 diagonal cells so both remain constrained by diagonals
    grid[0] = 0;
    grid[80] = 0;
    const hint = getNextHumanHint(grid, undefined, 'diagonal');
    expect(hint.status).toBe('step');
    const placement = getNextPlacementChain(grid, undefined, 'diagonal');
    expect(placement.status).toBe('placement');
    // Forcing chain accepts variant option without crashing
    expect(() =>
      findContradictionChain(grid, { variant: 'diagonal', minDepth: 1, maxDepth: 3 }),
    ).not.toThrow();
  });

  it('validates diagonal manifest schema cleanly', () => {
    const sampleHash = 'a'.repeat(64);
    const mf: DiagonalManifest = {
      version: 1,
      format: 'pack-a-v1',
      variant: 'diagonal',
      generatedAt: '2026-12-23T00:00:00.000Z',
      seed: 1,
      totalPuzzles: 3,
      tiers: {
        easy: {
          tier: 'easy',
          file: 'diagonal-easy.txt',
          count: 1,
          bytes: 88,
          sha256: sampleHash,
          clueRange: [28, 28],
          levelRange: [1, 1],
          logicalCount: 1,
          guessCount: 0,
          minScore: 40,
          maxScore: 40,
        },
        medium: {
          tier: 'medium',
          file: 'diagonal-medium.txt',
          count: 1,
          bytes: 88,
          sha256: sampleHash,
          clueRange: [24, 24],
          levelRange: [3, 3],
          logicalCount: 1,
          guessCount: 0,
          minScore: 90,
          maxScore: 90,
        },
        hard: {
          tier: 'hard',
          file: 'diagonal-hard.txt',
          count: 1,
          bytes: 88,
          sha256: sampleHash,
          clueRange: [19, 19],
          levelRange: [6, 6],
          logicalCount: 1,
          guessCount: 0,
          minScore: 200,
          maxScore: 200,
        },
      },
    };
    const encoded = encodeDiagonalManifest(mf);
    const decoded = decodeDiagonalManifest(encoded);
    expect(decoded.variant).toBe('diagonal');
    expect(DIAGONAL_TIERS).toEqual(['easy', 'medium', 'hard']);
    expect(decoded.totalPuzzles).toBe(3);
  });
});

describe('Diagonal Sudoku state, notes, pulses, persistence & stats isolation', () => {
  it('enforces diagonal peer checks on notes, auto-fill, conflict errors, and center-cell pulses', () => {
    const sol = findVerifiedDiagSolution();
    const solArr = parsePuzzle(sol)!;
    const pArr = new Uint8Array(solArr);
    const centerDigit = pArr[40]!;
    pArr[40] = 0; // empty center cell
    const entry: PackEntry = {
      puzzle: Array.from(pArr).join(''),
      maxTech: 'NS',
      score: 1,
      flag: 'L',
    };

    const diagState = createGameStateWithSolution(
      entry,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      sol,
      { variant: 'diagonal' },
    );

    // Placing corner digit (0) into center (40) is a diagonal conflict
    const conflictState = placeDigit(diagState, 40, pArr[0]! as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9);
    expect(getErrorCells(conflictState).has(0)).toBe(true);
    expect(getErrorCells(conflictState).has(40)).toBe(true);

    // Candidate legality blocks toggling corner digit as note on center cell in diagonal mode
    expect(isCandidateLegalAtCell(diagState.grid, 40, pArr[0]! as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, 'diagonal')).toBe(false);
    const noteBlocked = toggleNote(diagState, 40, pArr[0]! as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9);
    expect(noteBlocked).toBe(diagState);

    // Legal candidates on cell 40 only allow its true digit when all other 8 are visible via diagonals/row/col/box
    const legal = computeLegalCandidates(diagState.grid, 'diagonal');
    expect(legal[40]).toBe(1 << (centerDigit - 1));

    // fillLegalNotes uses diagonal topology
    const filled = fillLegalNotes(diagState);
    expect(getCellVisibleNotes(filled.grid, filled.notes, 40, 'diagonal')).toBe(1 << (centerDigit - 1));

    // Completion pulse fires diag:0 & diag:1 with deduplicated cells when center cell finishes both diagonals
    const pulseGrid = new Uint8Array(solArr);
    pulseGrid[40] = 0;
    pulseGrid[1] = 0; // keep game non-terminal so pulse detects mid-game units
    const prevPulseState = createGameStateWithSolution(
      { puzzle: Array.from(pulseGrid).join(''), maxTech: 'NS', score: 1, flag: 'L' },
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      sol,
      { variant: 'diagonal' },
    );
    const nextPulseState = placeDigit(prevPulseState, 40, centerDigit as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9);
    const pulse = detectCompletedPulses(prevPulseState, nextPulseState, new Set());
    expect(pulse.completedKeys).toContain('diag:0');
    expect(pulse.completedKeys).toContain('diag:1');
    expect(pulse.cellDelaysMs.has(40)).toBe(true);
    expect(pulse.cellDelaysMs.get(40)).toBe(0);

    // computeSolution / requestStepHint / requestPlacementHint preserve variant
    const computed = computeSolution(entry, 'diagonal');
    expect(isValidSolution(computed, 'diagonal')).toBe(true);
    const hinted = requestStepHint(diagState, 'classic');
    expect(hinted.activeHint?.mode).toBe('step');
    const placementHinted = requestPlacementHint(diagState);
    expect(placementHinted.activeHint?.mode).toBe('placement');

    // restartGame preserves diagonal variant
    expect(restartGame(diagState).variant).toBe('diagonal');
  });

  it('isolates classic & diagonal saves, played maps, SYNC_KEYS, stats, and backups', async () => {
    const storage = new MemoryStorageAdapter();
    expect(SYNC_KEYS.has(KEY_DIAGONAL_GAME)).toBe(false);
    expect(SYNC_KEYS.has(KEY_DIAGONAL_PLAYED)).toBe(false);
    expect(SYNC_KEYS.has(KEY_ACTIVE_VARIANT)).toBe(false);

    expect(await loadActiveVariant(storage)).toBe('classic');
    await saveActiveVariant(storage, 'diagonal');
    expect(await loadActiveVariant(storage)).toBe('diagonal');

    const sol = findVerifiedDiagSolution();
    const pArr = parsePuzzle(sol)!;
    pArr[0] = 0;
    const entry: PackEntry = {
      puzzle: Array.from(pArr).join(''),
      maxTech: 'NS',
      score: 1,
      flag: 'L',
    };

    const classic = createGameStateWithSolution(
      entry,
      { kind: 'pack', tier: 'easy', puzzleIndex: 3 },
      sol,
      { variant: 'classic' },
    );
    const diag = createGameStateWithSolution(
      entry,
      { kind: 'pack', tier: 'hard', puzzleIndex: 7 },
      sol,
      { variant: 'diagonal' },
    );

    await saveGameState(storage, classic);
    await saveGameState(storage, diag);

    expect(await storage.get(KEY_GAME)).not.toBeNull();
    expect(await storage.get(KEY_DIAGONAL_GAME)).not.toBeNull();

    const loadedClassic = await loadGameState(storage, 'classic');
    const loadedDiag = await loadGameState(storage, 'diagonal');
    expect(loadedClassic?.variant).toBe('classic');
    expect(loadedClassic?.source.puzzleIndex).toBe(3);
    expect(loadedDiag?.variant).toBe('diagonal');
    expect(loadedDiag?.source.puzzleIndex).toBe(7);

    await saveDiagonalPlayedMap(storage, { easy: [1, 2], medium: [5], hard: [9] });
    expect(await loadDiagonalPlayedMap(storage)).toEqual({ easy: [1, 2], medium: [5], hard: [9] });

    // Stats isolation: winning a diagonal hard game must NOT touch classic tiers or daily stats
    const baseStats = createEmptyPlayerStats();
    const wonDiag = placeDigit(diag, 0, parsePuzzle(sol)![0]! as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9);
    const rec = recordGameWin(baseStats, { ...wonDiag, elapsedSec: 123 }, '2026-12-23');
    expect(rec.isNewBest).toBe(true);
    expect(rec.stats.tiers.hard.completedCount).toBe(0);
    expect(rec.stats.daily.totalCompleted).toBe(0);
    expect(rec.stats.diagonal?.hard.completedCount).toBe(1);
    expect(rec.stats.diagonal?.hard.bestTimeSec).toBe(123);

    const summary = buildWinSummary(wonDiag, rec.stats, {
      isNewBest: true,
      previousBestSec: null,
      previousAvgSec: null,
      previousStreak: 0,
      isFirstDailyWinToday: false,
      isFirstClue17Win: false,
    });
    expect(summary.subtitle).toContain('对角线');
    expect(summary.subtitle).toContain('困难 #8');

    // Merge & normalize & backup round-trip
    const merged = mergePlayerStats(baseStats, rec.stats, '2026-12-23');
    expect(merged.diagonal?.hard.completedCount).toBe(1);
    const normalized = normalizePlayerStats(rec.stats, '2026-12-23');
    expect(normalized.diagonal?.hard.bestTimeSec).toBe(123);

    const backupJson = serializeProgressBackup({
      settings: { theme: 'eyecare', inputMode: 'cell-first', errorMode: 'conflict' },
      stats: rec.stats,
      played: {
        indices: { easy: [], medium: [], hard: [], clue17: [] },
        cycles: { easy: 0, medium: 0, hard: 0, clue17: 0 },
      },
      diagonalPlayed: { easy: [2, 5], medium: [], hard: [7] },
    });
    const parsed = parseProgressBackup(backupJson, '2026-12-23');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.stats.diagonal?.hard.completedCount).toBe(1);
      expect(parsed.backup.diagonalPlayed).toEqual({ easy: [2, 5], medium: [], hard: [7] });
      const applied = await applyProgressBackup(
        storage,
        {
          stats: baseStats,
          played: {
            indices: { easy: [], medium: [], hard: [], clue17: [] },
            cycles: { easy: 0, medium: 0, hard: 0, clue17: 0 },
          },
          diagonalPlayed: { easy: [1, 2], medium: [4], hard: [] },
        },
        parsed.backup,
        '2026-12-23',
      );
      expect(applied.diagonalPlayed).toEqual({ easy: [1, 2, 5], medium: [4], hard: [7] });
      expect(await loadDiagonalPlayedMap(storage)).toEqual({
        easy: [1, 2, 5],
        medium: [4],
        hard: [7],
      });
    }
  });
});
