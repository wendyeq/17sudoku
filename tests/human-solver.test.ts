import { describe, expect, it } from 'vitest';
import {
  ALL_CANDIDATES,
  DIGIT_BIT,
  TECHNIQUE_INFO,
  TECHNIQUE_ORDER,
  getNextHumanHint,
  getNextPlacementChain,
  gridToString,
  humanSolve,
  isValidSolution,
  solveBitmask,
} from '../src/core/index.ts';
import type { TechniqueCode } from '../src/core/types.ts';

function computeWeightedScore(counts: Record<TechniqueCode, number>): number {
  let s = 0;
  for (const code of TECHNIQUE_ORDER) {
    s += counts[code] * TECHNIQUE_INFO[code].weight;
  }
  return s;
}

const EASY_NS_ONLY =
  '534678912672195348198342567859761423426853791713924856961537284287419635345286170';

const EASY_CLASSIC =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';

// Verified real 17-clue fixtures from sudoku17.txt covering every technique L2..L10 & L99
const FIXTURES_BY_MAX_TECH: Readonly<Record<Exclude<TechniqueCode, 'NS'>, string>> = {
  HS_BOX:
    '000000014008005000020000000000020705100000000000000800070000530600140000000200000',
  HS_LINE:
    '000000010400000000020000000000050407008000300001090000300400200050100000000806000',
  LOCKED:
    '000000012008030000000000040120500000000004700060000000507000300000620000000100000',
  NP:
    '000000021005080000600000000000670300120000500400000000000201040003000000080000000',
  HP:
    '000000021030400000700000000100082000000000540000000000000560300290000000004700000',
  NT:
    '000000031080000070000920000401000000000200800300000000090000250000080600000001000',
  HT:
    '000001900700030000200000000050000070010004000000200000000060105800700030000000400',
  XW:
    '000070900020600000500000300040000021700030000000000000000201080900000700000400000',
  XYW:
    '000000017300080000000000000007100006000040300085000000200000840010700000000500000',
  SF:
    '000029000000000100000030000009000020080004000050700000000100805300800600200000000',
  GUESS:
    '000000012400090000000000050070200000600000400000108000018000000000030700502000000',
};

describe('human-solver', () => {
  it('solves NS-only and Easy puzzles and agrees between recordSteps true/false', () => {
    const nsRes = humanSolve(EASY_NS_ONLY, { recordSteps: true });
    expect(nsRes.solved).toBe(true);
    expect(nsRes.hasContradiction).toBe(false);
    expect(nsRes.contradictionCells).toHaveLength(0);
    expect(nsRes.maxTech).toBe('NS');
    expect(nsRes.maxLevel).toBe(1);
    expect(nsRes.score).toBe(1);
    expect(nsRes.flag).toBe('L');
    expect(nsRes.steps).toHaveLength(1);

    const bit = solveBitmask(EASY_CLASSIC, 2);
    expect(bit.status).toBe('unique');

    const res = humanSolve(EASY_CLASSIC, { recordSteps: true });
    expect(res.solved).toBe(true);
    expect(res.requiresGuess).toBe(false);
    expect(res.hasContradiction).toBe(false);
    expect(res.flag).toBe('L');
    expect(res.maxLevel).toBeLessThanOrEqual(2);
    expect(gridToString(res.finalGrid)).toBe(bit.solutionString);
    expect(res.score).toBe(computeWeightedScore(res.techCounts));

    const fast = humanSolve(EASY_CLASSIC, { recordSteps: false });
    expect(fast.maxTech).toBe(res.maxTech);
    expect(fast.score).toBe(res.score);
    expect(fast.techCounts).toEqual(res.techCounts);
    expect(fast.steps).toHaveLength(0);
  });

  it('supports initialCandidates and distinguishes hasContradiction from requiresGuess', () => {
    const bit = solveBitmask(EASY_CLASSIC, 2);
    const sol = bit.solutionString!;

    // 1. User-supplied initialCandidates with a narrowed candidate on an empty cell (cell 2 = digit '4')
    const customCands = new Uint16Array(81).fill(ALL_CANDIDATES);
    const targetCell = 2; // R1C3, true digit is 4
    const trueDigit = Number(sol[targetCell]);
    customCands[targetCell] = DIGIT_BIT[trueDigit]!;
    const snapshot = new Uint16Array(customCands);

    const hint = getNextHumanHint(EASY_CLASSIC, customCands);
    expect(hint.status).toBe('step');
    if (hint.status === 'step') {
      expect(hint.step.technique).toBe('NS');
      expect(hint.step.placements).toEqual([{ cell: targetCell, digit: trueDigit }]);
    }
    // Caller's initialCandidates buffer must not be mutated
    expect(customCands).toEqual(snapshot);

    // 2. Over-pruned initialCandidates (0 candidates on an empty cell) => contradiction, NOT requiresGuess
    const brokenCands = new Uint16Array(81).fill(ALL_CANDIDATES);
    brokenCands[targetCell] = 0;

    const res = humanSolve(EASY_CLASSIC, { initialCandidates: brokenCands });
    expect(res.solved).toBe(false);
    expect(res.hasContradiction).toBe(true);
    expect(res.contradictionCells).toEqual([targetCell]);
    expect(res.requiresGuess).toBe(false);
    expect(res.techCounts.GUESS).toBe(0);

    // 3. Invalid initialCandidates length throws
    expect(() =>
      humanSolve(EASY_CLASSIC, { initialCandidates: new Uint16Array(80) }),
    ).toThrow(/initialCandidates/);
  });

  it('returns structured statuses for getNextHumanHint (step / solved / stuck / contradiction / conflict)', () => {
    // step
    const stepHint = getNextHumanHint(EASY_CLASSIC);
    expect(stepHint.status).toBe('step');
    if (stepHint.status === 'step') {
      expect(stepHint.step.explanation.length).toBeGreaterThan(5);
      expect(stepHint.candidates).toHaveLength(81);
    }

    // solved
    const solvedStr = solveBitmask(EASY_CLASSIC, 2).solutionString!;
    expect(getNextHumanHint(solvedStr)).toEqual({ status: 'solved' });

    // conflict (duplicate '1' in row 1)
    const conflictHint = getNextHumanHint('11' + '0'.repeat(79));
    expect(conflictHint.status).toBe('conflict');
    if (conflictHint.status === 'conflict') {
      expect(conflictHint.conflictCells).toEqual([0, 1]);
      expect(conflictHint.message).toContain('R1C1');
    }

    // contradiction (R1C1 has 0 legal candidates: 1..8 in row, 9 in col, no initial conflict)
    const zeroCandBoard = '012345678' + '9' + '0'.repeat(71);
    const contraHint = getNextHumanHint(zeroCandBoard);
    expect(contraHint.status).toBe('contradiction');
    if (contraHint.status === 'contradiction') {
      expect(contraHint.contradictionCells).toEqual([0]);
    }

    // stuck (board & candidates at GUESS stall point)
    const stalled = humanSolve(FIXTURES_BY_MAX_TECH.GUESS, { recordSteps: false });
    expect(stalled.requiresGuess).toBe(true);
    const stuckHint = getNextHumanHint(stalled.finalGrid, stalled.finalCandidates);
    expect(stuckHint.status).toBe('stuck');
    if (stuckHint.status === 'stuck') {
      expect(stuckHint.bottleneckCells.length).toBeGreaterThan(0);
    }
  });

  it('advances elimination steps until next placement or stall via getNextPlacementChain', () => {
    // 1. Construct a state right before an elimination step (LOCKED) that unlocks a placement
    const lockedPuzzle = FIXTURES_BY_MAX_TECH.LOCKED;
    const sol = solveBitmask(lockedPuzzle, 2).solutionString!;
    const full = humanSolve(lockedPuzzle, { recordSteps: true });
    const firstElimIdx = full.steps.findIndex((s) => s.placements.length === 0);
    expect(firstElimIdx).toBeGreaterThanOrEqual(0);

    // Replay placements prior to first elimination to reach an elimination-first board state
    const preGrid = new Uint8Array(81);
    for (let i = 0; i < 81; i++) preGrid[i] = Number(lockedPuzzle[i]);
    for (let i = 0; i < firstElimIdx; i++) {
      for (const p of full.steps[i]!.placements) {
        preGrid[p.cell] = p.digit;
      }
    }

    const chain = getNextPlacementChain(preGrid);
    expect(chain.status).toBe('placement');
    if (chain.status === 'placement') {
      expect(chain.eliminationSteps.length).toBeGreaterThan(0);
      expect(chain.steps.length).toBe(chain.eliminationSteps.length + 1);
      expect(chain.placementStep.placements.length).toBe(1);
      expect(String(chain.placement.digit)).toBe(sol[chain.placement.cell]);
    }

    // 2. Immediate placement board => 0 eliminationSteps, 1 placementStep
    const easyChain = getNextPlacementChain(EASY_NS_ONLY);
    expect(easyChain.status).toBe('placement');
    if (easyChain.status === 'placement') {
      expect(easyChain.eliminationSteps).toHaveLength(0);
      expect(easyChain.placement).toEqual({ cell: 80, digit: 9 });
    }

    // 3. Solved / conflict / contradiction / stuck
    expect(getNextPlacementChain(sol).status).toBe('solved');
    expect(getNextPlacementChain('11' + '0'.repeat(79)).status).toBe('conflict');
    expect(getNextPlacementChain('012345678' + '9' + '0'.repeat(71)).status).toBe(
      'contradiction',
    );

    const stalled = humanSolve(FIXTURES_BY_MAX_TECH.GUESS, { recordSteps: false });
    const stuckChain = getNextPlacementChain(stalled.finalGrid, stalled.finalCandidates);
    expect(stuckChain.status).toBe('stuck');
    if (stuckChain.status === 'stuck') {
      expect(stuckChain.bottleneckCells.length).toBeGreaterThan(0);
    }
  });

  it('handles an already-solved board cleanly with score 0', () => {
    const solved = solveBitmask(EASY_CLASSIC, 2).solutionString!;
    const res = humanSolve(solved);
    expect(res.solved).toBe(true);
    expect(res.requiresGuess).toBe(false);
    expect(res.hasContradiction).toBe(false);
    expect(res.flag).toBe('L');
    expect(res.score).toBe(0);
    expect(res.steps).toHaveLength(0);
    expect(res.stuckCellCount).toBe(0);
  });

  it('exercises every single technique L2..L10 and L99 soundly against the unique solution', () => {
    for (const [expectedTech, puzzle] of Object.entries(FIXTURES_BY_MAX_TECH) as [
      Exclude<TechniqueCode, 'NS'>,
      string,
    ][]) {
      const bit = solveBitmask(puzzle, 2);
      expect(bit.status).toBe('unique');
      const sol = bit.solutionString!;

      const res = humanSolve(puzzle, { recordSteps: true });
      expect(res.hasContradiction).toBe(false);
      expect(res.maxTech).toBe(expectedTech);
      expect(res.maxLevel).toBe(TECHNIQUE_INFO[expectedTech].level);
      expect(res.techCounts[expectedTech]).toBeGreaterThan(0);
      expect(res.score).toBe(computeWeightedScore(res.techCounts));

      if (expectedTech === 'GUESS') {
        expect(res.solved).toBe(false);
        expect(res.requiresGuess).toBe(true);
        expect(res.flag).toBe('G');
        expect(res.stuckCellCount).toBeGreaterThan(0);
        expect(res.bottleneckCells.length).toBeGreaterThan(0);
        expect(res.steps[res.steps.length - 1]?.technique).toBe('GUESS');
      } else {
        expect(res.solved).toBe(true);
        expect(res.requiresGuess).toBe(false);
        expect(res.flag).toBe('L');
        expect(isValidSolution(res.finalGrid)).toBe(true);
        expect(gridToString(res.finalGrid)).toBe(sol);
      }

      for (const step of res.steps) {
        expect(step.explanation.length).toBeGreaterThan(0);
        for (const pl of step.placements) {
          expect(String(pl.digit)).toBe(sol[pl.cell]);
        }
        for (const el of step.eliminations) {
          const trueDigit = Number(sol[el.cell]);
          expect(el.digits).not.toContain(trueDigit);
        }
      }
    }
  });

  it('detects unit-level missing-digit contradictions and does not misclassify maxSteps truncation as GUESS', () => {
    // Every empty cell in Row 1 (R1C7..R1C9) still has candidates {7,8}, yet digit 9 has no legal
    // cell left in Row 1 because R2C7=9 occupies Box 3 (no initial row/col/box duplicate conflict).
    const board = new Uint8Array(81);
    board[0] = 1;
    board[1] = 2;
    board[2] = 3;
    board[3] = 4;
    board[4] = 5;
    board[5] = 6;
    board[1 * 9 + 6] = 9; // R2C7 = 9 blocks 9 from R1C7..R1C9 (all in Box 3)

    const res = humanSolve(board, { recordSteps: false });
    expect(res.solved).toBe(false);
    expect(res.hasContradiction).toBe(true);
    expect(res.requiresGuess).toBe(false);
    expect(res.contradictionCells).toEqual([6, 7, 8]);

    const hint = getNextHumanHint(board);
    expect(hint.status).toBe('contradiction');

    // Truncating with small maxSteps must not mark requiresGuess / flag='G'
    const truncated = humanSolve(EASY_CLASSIC, { maxSteps: 2, recordSteps: false });
    expect(truncated.solved).toBe(false);
    expect(truncated.requiresGuess).toBe(false);
    expect(truncated.flag).toBe('L');
    expect(truncated.techCounts.GUESS).toBe(0);
  });

  it('exercises column-based X-Wing and Swordfish via transposed fixtures and targeted patterns', () => {
    const transpose = (p: string): string => {
      let out = '';
      for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          out += p[c * 9 + r]!;
        }
      }
      return out;
    };

    // Transposed real fixtures remain uniquely solvable and match bit-solver solution
    for (const tech of ['XW', 'SF'] as const) {
      const trans = transpose(FIXTURES_BY_MAX_TECH[tech]);
      const transBit = solveBitmask(trans, 2);
      expect(transBit.status).toBe('unique');
      const transRes = humanSolve(trans, { recordSteps: true });
      expect(transRes.solved).toBe(true);
      expect(gridToString(transRes.finalGrid)).toBe(transBit.solutionString);
    }

    // Direct Col-based X-Wing pattern on digit 1 in Cols 1,4 & Rows 1,4 (eliminating 1 from R1C7, R4C7)
    // All cells keep >= 4 candidates so L1..L7 and Row-based X-Wing do not fire first.
    const emptyBoard = '0'.repeat(81);
    const xwCands = new Uint16Array(81).fill(ALL_CANDIDATES);
    const d1 = DIGIT_BIT[1]!;
    for (const col of [0, 3]) {
      for (let r = 0; r < 9; r++) {
        if (r !== 0 && r !== 3) xwCands[r * 9 + col]! &= ~d1;
      }
    }
    const xwHint = getNextHumanHint(emptyBoard, xwCands);
    expect(xwHint.status).toBe('step');
    if (xwHint.status === 'step') {
      expect(xwHint.step.technique).toBe('XW');
      expect(xwHint.step.explanation).toContain('in Cols 1,4 & Rows 1,4');
      expect(xwHint.step.eliminations.length).toBeGreaterThan(0);
      expect(xwHint.step.eliminations.every((e) => e.digits.includes(1))).toBe(true);
    }

    // Direct Col-based Swordfish pattern on digit 1 in Cols 1,4,7 & Rows 1,4,7
    const sfCands = new Uint16Array(81).fill(ALL_CANDIDATES);
    for (const col of [0, 3, 6]) {
      for (let r = 0; r < 9; r++) {
        if (r !== 0 && r !== 3 && r !== 6) sfCands[r * 9 + col]! &= ~d1;
      }
    }
    const sfHint = getNextHumanHint(emptyBoard, sfCands);
    expect(sfHint.status).toBe('step');
    if (sfHint.status === 'step') {
      expect(sfHint.step.technique).toBe('SF');
      expect(sfHint.step.explanation).toContain('in Cols 1,4,7 & Rows 1,4,7');
      expect(sfHint.step.eliminations.length).toBeGreaterThan(0);
      expect(sfHint.step.eliminations.every((e) => e.digits.includes(1))).toBe(true);
    }
  });

  it('throws on malformed input or initial board conflict', () => {
    expect(() => humanSolve('bad')).toThrow();
    expect(() => humanSolve('11' + '0'.repeat(79))).toThrow(/Initial conflict/);
    expect(() => humanSolve(new Uint8Array(10))).toThrow();
  });
});
