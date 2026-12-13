import { describe, expect, it } from 'vitest';
import {
  applyTransform,
  countClues,
  createRng,
  generateTransform,
  hasUniqueSolution,
  humanSolve,
  isValidSolution,
  solveBitmask,
  transformPair,
  transformPuzzle,
} from '../src/core/index.ts';

const SAMPLE_17 =
  '000000010400000000020000000000050407008000300001090000300400200050100000000806000';

describe('transform', () => {
  it('is strictly deterministic for a given seed', () => {
    const a = transformPuzzle(SAMPLE_17, 20261212);
    const b = transformPuzzle(SAMPLE_17, 20261212);
    const c = transformPuzzle(SAMPLE_17, 20261213);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(SAMPLE_17);
  });

  it('preserves clue count, unique solution, and solution isomorphism', () => {
    const rawBit = solveBitmask(SAMPLE_17, 2);
    expect(rawBit.status).toBe('unique');
    const rawHuman = humanSolve(SAMPLE_17, { recordSteps: false });

    for (const seed of [1, 42, 20261212, 999999]) {
      const { puzzle, solution } = transformPair(SAMPLE_17, rawBit.solutionString!, seed);
      expect(countClues(puzzle)).toBe(17);
      expect(isValidSolution(solution)).toBe(true);
      expect(hasUniqueSolution(puzzle)).toBe(true);

      const tBit = solveBitmask(puzzle, 2);
      expect(tBit.solutionString).toBe(solution);

      const tHuman = humanSolve(puzzle, { recordSteps: false });
      expect(tHuman.flag).toBe(rawHuman.flag);
    }
  });

  it('rejects invalid puzzle strings and invalid rng bounds', () => {
    const tf = generateTransform(123);
    expect(() => applyTransform('short', tf)).toThrow();
    const rng = createRng(123);
    expect(() => rng.nextInt(0)).toThrow(RangeError);
  });
});
