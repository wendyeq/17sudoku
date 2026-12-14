import { describe, expect, it } from 'vitest';
import {
  countClues,
  gridToString,
  hasUniqueSolution,
  isValidPuzzleString,
  isValidSolution,
  parsePuzzle,
  solveBitmask,
  solveFirstSolution,
  solveSudoku,
} from '../src/core/bit-solver.ts';

const PUZZLE_17_LINE1 =
  '000000010400000000020000000000050407008000300001090000300400200050100000000806000';

const EASY_PUZZLE =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
const EASY_SOLUTION =
  '534678912672195348198342567859761423426853791713924856961537284287419635345286179';

describe('bit-solver', () => {
  it('solves valid unique 17-clue and standard puzzles', () => {
    expect(countClues(PUZZLE_17_LINE1)).toBe(17);
    const res17 = solveBitmask(PUZZLE_17_LINE1, 2);
    expect(res17.status).toBe('unique');
    expect(res17.solutionCount).toBe(1);
    expect(res17.solutionString).not.toBeNull();
    expect(isValidSolution(res17.solutionString!)).toBe(true);
    // All givens must be preserved
    for (let i = 0; i < 81; i++) {
      if (PUZZLE_17_LINE1[i] !== '0') {
        expect(res17.solutionString![i]).toBe(PUZZLE_17_LINE1[i]);
      }
    }

    expect(hasUniqueSolution(EASY_PUZZLE)).toBe(true);
    expect(solveSudoku(EASY_PUZZLE)).toBe(EASY_SOLUTION);
    expect(solveFirstSolution(EASY_PUZZLE)).toBe(EASY_SOLUTION);
  });

  it('computes fast first solution via solveFirstSolution (limit = 1)', () => {
    const sol17 = solveFirstSolution(PUZZLE_17_LINE1);
    expect(sol17).not.toBeNull();
    expect(isValidSolution(sol17!)).toBe(true);

    // Multi-solution board with limit = 1 reports 'found' (uniqueness not verified), not 'unique'
    const res1 = solveBitmask('0'.repeat(81), 1);
    expect(res1.status).toBe('found');
    expect(res1.solutionCount).toBe(1);
    expect(isValidSolution(res1.solutionString!)).toBe(true);

    // Multi-solution board still returns a valid first solution immediately
    const emptySol = solveFirstSolution('0'.repeat(81));
    expect(emptySol).not.toBeNull();
    expect(isValidSolution(emptySol!)).toBe(true);

    // Invalid or unsolvable board returns null
    expect(solveFirstSolution('11' + '0'.repeat(79))).toBeNull();
    expect(solveFirstSolution('bad')).toBeNull();
  });

  it('handles an already-solved 81-clue board', () => {
    const res = solveBitmask(EASY_SOLUTION, 2);
    expect(res.status).toBe('unique');
    expect(res.solutionString).toBe(EASY_SOLUTION);
    expect(countClues(EASY_SOLUTION)).toBe(81);
  });

  it('detects multiple solutions and respects limit', () => {
    // Empty board has many solutions
    const empty = '0'.repeat(81);
    const res2 = solveBitmask(empty, 2);
    expect(res2.status).toBe('multiple');
    expect(res2.solutionCount).toBe(2);
    expect(res2.solutionString).not.toBeNull();
    expect(isValidSolution(res2.solutionString!)).toBe(true);
    expect(hasUniqueSolution(empty)).toBe(false);
    expect(solveSudoku(empty)).toBeNull();

    const res5 = solveBitmask(empty, 5);
    expect(res5.status).toBe('multiple');
    expect(res5.solutionCount).toBe(5);
  });

  it('detects unsolvable puzzle with no initial conflict', () => {
    // Valid initial clues in row/col/box, but R1C1 has no legal digit (1..8 in row, 9 in col)
    const noSol =
      '012345678' +
      '900000000' +
      '000000000' +
      '000000000' +
      '000000000' +
      '000000000' +
      '000000000' +
      '000000000' +
      '000000000';
    const res = solveBitmask(noSol, 2);
    expect(res.status).toBe('none');
    expect(res.solutionCount).toBe(0);
    expect(res.solution).toBeNull();
  });

  it('detects initial row, column, and box conflicts', () => {
    const rowConflict = '11' + '0'.repeat(79);
    const colConflict = '1' + '0'.repeat(8) + '1' + '0'.repeat(71);
    const boxConflict = '1' + '0'.repeat(9) + '1' + '0'.repeat(70);

    for (const p of [rowConflict, colConflict, boxConflict]) {
      const res = solveBitmask(p, 2);
      expect(res.status).toBe('invalid');
      expect(res.error).toContain('Initial conflict');
    }
  });

  it('rejects malformed strings, invalid Uint8Array inputs, and invalid limits', () => {
    expect(isValidPuzzleString('0'.repeat(80))).toBe(false);
    expect(isValidPuzzleString('0'.repeat(82))).toBe(false);
    expect(isValidPuzzleString('.' + '0'.repeat(80))).toBe(false);
    expect(parsePuzzle('abc')).toBeNull();

    expect(solveBitmask('short', 2).status).toBe('invalid');
    expect(solveBitmask(new Uint8Array(80), 2).status).toBe('invalid');

    const badDigit = new Uint8Array(81);
    badDigit[5] = 10;
    expect(solveBitmask(badDigit, 2).status).toBe('invalid');

    expect(() => solveBitmask(EASY_PUZZLE, 0)).toThrow(RangeError);

    const parsed = parsePuzzle(EASY_PUZZLE)!;
    expect(gridToString(parsed)).toBe(EASY_PUZZLE);
    expect(isValidSolution(EASY_PUZZLE)).toBe(false);
  });

  it('keeps returned solution buffers isolated across consecutive calls and solves hardest 17-clue/G puzzles', () => {
    const first = solveBitmask(EASY_PUZZLE, 2);
    expect(first.status).toBe('unique');
    const snapshot = new Uint8Array(first.solution!);

    // Subsequent solve reuses shared workspace internally and must NOT mutate `first.solution`
    const second = solveBitmask(PUZZLE_17_LINE1, 2);
    expect(second.status).toBe('unique');
    expect(first.solution).toEqual(snapshot);
    expect(gridToString(first.solution!)).toBe(EASY_SOLUTION);

    // Already-solved board respects limit=1 ('found') vs limit=2 ('unique')
    const solved1 = solveBitmask(EASY_SOLUTION, 1);
    expect(solved1.status).toBe('found');
    expect(solved1.solutionCount).toBe(1);
    expect(solved1.solutionString).toBe(EASY_SOLUTION);

    // Hardest known puzzles (Inkala 2012, Easter Monster, Platinum Blonde, GUESS 17-clue)
    const hardPuzzles = [
      '800000000003600000070090200050007000000045700000100030001000068008500010090000400',
      '000000000000003085001020000000507000004000100090000000500000073002010000000040009',
      '000801000000000043500000000000070800000000100020030000600000075003400000000200600',
      '000000012400090000000000050070200000600000400000108000018000000000030700502000000',
    ];
    for (const p of hardPuzzles) {
      const res = solveBitmask(p, 2);
      expect(res.status).toBe('unique');
      expect(res.solutionCount).toBe(1);
      expect(isValidSolution(res.solutionString!)).toBe(true);
      for (let i = 0; i < 81; i++) {
        if (p[i] !== '0') expect(res.solutionString![i]).toBe(p[i]);
      }
    }

    // Unit-missing-digit contradiction (every empty cell still has >=2 candidates, yet R1 has no slot for 9)
    const unitDeadEnd = new Uint8Array(81);
    unitDeadEnd[0] = 1;
    unitDeadEnd[1] = 2;
    unitDeadEnd[2] = 3;
    unitDeadEnd[3] = 4;
    unitDeadEnd[4] = 5;
    unitDeadEnd[5] = 6;
    unitDeadEnd[1 * 9 + 6] = 9;
    const deadRes = solveBitmask(unitDeadEnd, 2);
    expect(deadRes.status).toBe('none');
    expect(deadRes.solutionCount).toBe(0);
    expect(deadRes.solution).toBeNull();
    expect(deadRes.solutionString).toBeNull();

    // Invalid digit check precedes initial conflict check (matches original precedence)
    const conflictAndBadDigit = new Uint8Array(81);
    conflictAndBadDigit[0] = 1;
    conflictAndBadDigit[1] = 1;
    conflictAndBadDigit[50] = 12;
    const errRes = solveBitmask(conflictAndBadDigit, 2);
    expect(errRes.status).toBe('invalid');
    expect(errRes.error).toBe('Invalid digit 12 at cell 50');
  });
});
