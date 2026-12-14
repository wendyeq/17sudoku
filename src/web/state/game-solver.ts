import { solveFirstSolution } from '../../core/bit-solver.ts';
import { findContradictionChain } from '../../core/forcing-chain.ts';
import {
  getNextHumanHint,
  getNextPlacementChain,
  humanSolve,
} from '../../core/human-solver.ts';
import type { PackEntry } from '../../core/types.ts';
import {
  createGameStateWithSolution,
  findWrongUserCells,
  type CreateGameOptions,
  type GameState,
  type HintStyle,
  type PuzzleSource,
} from './board-state.ts';
import { parsePuzzle } from './grid-utils.ts';

/**
 * Computes the solved final grid at game start:
 * - L-flagged puzzles use humanSolve({ recordSteps: false }) (< 0.1 ms)
 * - G-flagged puzzles (or fallback) use solveFirstSolution
 */
export function computeSolution(entry: PackEntry): Uint8Array {
  if (entry.flag === 'L') {
    const res = humanSolve(entry.puzzle, { recordSteps: false });
    if (res.solved) {
      return new Uint8Array(res.finalGrid);
    }
  }
  const solStr = solveFirstSolution(entry.puzzle);
  if (!solStr) {
    throw new Error('Puzzle has no valid solution');
  }
  const parsed = parsePuzzle(solStr);
  if (!parsed) {
    throw new Error('Invalid solution grid');
  }
  return parsed;
}

export function createGameState(
  entry: PackEntry,
  source: PuzzleSource,
  options: CreateGameOptions = {},
): GameState {
  const solution = computeSolution(entry);
  return createGameStateWithSolution(entry, source, solution, options);
}

/**
 * Previews the next single human logical step using controlled hintCandidates.
 */
export function requestStepHint(state: GameState, hintStyle: HintStyle = 'classic'): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  const result = getNextHumanHint(state.grid, state.hintCandidates ?? undefined);
  if (
    result.status === 'conflict' ||
    result.status === 'contradiction' ||
    result.status === 'solved'
  ) {
    return {
      ...state,
      activeHint: { mode: 'step', result },
    };
  }
  const wrongCells = findWrongUserCells(state);
  if (wrongCells.length > 0) {
    return {
      ...state,
      activeHint: { mode: 'wrong-entries', wrongCells },
    };
  }

  if (
    hintStyle === 'chain' &&
    (result.status === 'stuck' || (result.status === 'step' && result.step.level >= 3))
  ) {
    const chain = findContradictionChain(state.grid, {
      initialCandidates: state.hintCandidates ?? undefined,
      minDepth: 1,
      maxDepth: 5,
    });
    if (chain && state.solution[chain.startCell] === chain.provenDigit) {
      return {
        ...state,
        activeHint: {
          mode: 'chain',
          chain,
          stepIndex: chain.steps.length + 1,
        },
      };
    }
  }

  return {
    ...state,
    activeHint: { mode: 'step', result },
  };
}

/**
 * Previews a placement chain via getNextPlacementChain.
 */
export function requestPlacementHint(state: GameState): GameState {
  if (state.status !== 'playing' || state.isPaused) return state;
  const result = getNextPlacementChain(state.grid, state.hintCandidates ?? undefined);
  if (
    result.status === 'conflict' ||
    result.status === 'contradiction' ||
    result.status === 'solved'
  ) {
    return {
      ...state,
      activeHint: { mode: 'placement', result },
    };
  }
  const wrongCells = findWrongUserCells(state);
  if (wrongCells.length > 0) {
    return {
      ...state,
      activeHint: { mode: 'wrong-entries', wrongCells },
    };
  }
  return {
    ...state,
    activeHint: { mode: 'placement', result },
  };
}
