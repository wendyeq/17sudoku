import { parentPort } from 'node:worker_threads';
import {
  countClues,
  createEmptyTechCounts,
  humanSolve,
  isValidPuzzleString,
  solveBitmask,
} from '../core/index.ts';
import type { DifficultyTier, PackEntry, TechniqueCode } from '../core/types.ts';
import { deriveForTier } from './derive.ts';
import type { DeriveOptions } from './derive.ts';
import type { SelectedPuzzleRecord, Stage1Record, Stage2Record } from './types.ts';

export interface Stage1Task {
  readonly kind: 'stage1';
  readonly items: readonly { readonly source_id: number; readonly line: string }[];
}

export interface Stage1TaskResult {
  readonly valid: Stage1Record[];
  readonly invalidFormatCount: number;
  readonly noSolutionCount: number;
  readonly multipleSolutionCount: number;
}

export interface Stage2Task {
  readonly kind: 'stage2';
  readonly items: readonly Stage1Record[];
}

export interface Stage2TaskResult {
  readonly rated: Stage2Record[];
}

export interface Stage3DeriveTask {
  readonly kind: 'stage3_derive';
  readonly tier: DifficultyTier;
  readonly seed: number;
  readonly deriveOptions?: DeriveOptions;
  readonly items: readonly Stage2Record[];
}

export interface Stage3DeriveTaskResult {
  readonly results: (SelectedPuzzleRecord | null)[];
}

export interface Stage4VerifyTask {
  readonly kind: 'stage4_verify';
  readonly tier: DifficultyTier;
  readonly entries: readonly PackEntry[];
}

export interface Stage4VerifyTaskResult {
  readonly uniqueSolutionsPassed: boolean;
  readonly ratingRoundTripPassed: boolean;
  readonly rangeChecksPassed: boolean;
  readonly clueMin: number;
  readonly clueMax: number;
  readonly scoreMin: number;
  readonly scoreMax: number;
  readonly logicalCount: number;
  readonly guessCount: number;
  readonly techDistribution: Record<TechniqueCode, number>;
  readonly failures: string[];
}

export type WorkerTask =
  | Stage1Task
  | Stage2Task
  | Stage3DeriveTask
  | Stage4VerifyTask;

export interface WorkerTaskResultMap {
  readonly stage1: Stage1TaskResult;
  readonly stage2: Stage2TaskResult;
  readonly stage3_derive: Stage3DeriveTaskResult;
  readonly stage4_verify: Stage4VerifyTaskResult;
}

export type WorkerTaskResult = WorkerTaskResultMap[WorkerTask['kind']];

export function executeWorkerTask(task: WorkerTask): WorkerTaskResult {
  switch (task.kind) {
    case 'stage1': {
      const valid: Stage1Record[] = [];
      let invalidFormatCount = 0;
      let noSolutionCount = 0;
      let multipleSolutionCount = 0;

      for (const item of task.items) {
        const puzzle = item.line.trim();
        if (!isValidPuzzleString(puzzle)) {
          invalidFormatCount++;
          continue;
        }
        const res = solveBitmask(puzzle, 2);
        if (res.status === 'unique' && res.solutionString) {
          valid.push({
            source_id: item.source_id,
            puzzle,
            solution: res.solutionString,
            clues: countClues(puzzle),
          });
        } else if (res.status === 'invalid') {
          invalidFormatCount++;
        } else if (res.status === 'none') {
          noSolutionCount++;
        } else {
          multipleSolutionCount++;
        }
      }
      return { valid, invalidFormatCount, noSolutionCount, multipleSolutionCount };
    }

    case 'stage2': {
      const rated: Stage2Record[] = new Array(task.items.length);
      for (let i = 0; i < task.items.length; i++) {
        const rec = task.items[i]!;
        const res = humanSolve(rec.puzzle, { recordSteps: false });
        rated[i] = {
          ...rec,
          maxTech: res.maxTech,
          maxLevel: res.maxLevel,
          flag: res.flag,
          score: res.score,
          techCounts: res.techCounts,
          stuckCellCount: res.stuckCellCount,
        };
      }
      return { rated };
    }

    case 'stage3_derive': {
      const results: (SelectedPuzzleRecord | null)[] = new Array(task.items.length);
      for (let i = 0; i < task.items.length; i++) {
        results[i] = deriveForTier(
          task.tier,
          task.items[i]!,
          task.seed,
          task.deriveOptions,
        );
      }
      return { results };
    }

    case 'stage4_verify': {
      let uniqueSolutionsPassed = true;
      let ratingRoundTripPassed = true;
      let rangeChecksPassed = true;
      let clueMin = 81;
      let clueMax = 0;
      let scoreMin = Number.POSITIVE_INFINITY;
      let scoreMax = 0;
      let logicalCount = 0;
      let guessCount = 0;
      const techDistribution = createEmptyTechCounts();
      const failures: string[] = [];

      for (let i = 0; i < task.entries.length; i++) {
        const entry = task.entries[i]!;
        const clues = countClues(entry.puzzle);
        if (clues < clueMin) clueMin = clues;
        if (clues > clueMax) clueMax = clues;
        if (entry.score < scoreMin) scoreMin = entry.score;
        if (entry.score > scoreMax) scoreMax = entry.score;
        if (entry.flag === 'L') logicalCount++;
        else guessCount++;
        techDistribution[entry.maxTech]++;

        const bitRes = solveBitmask(entry.puzzle, 2);
        if (bitRes.status !== 'unique') {
          uniqueSolutionsPassed = false;
          if (failures.length < 10) {
            failures.push(`${task.tier}[${i}]: bit-solver status=${bitRes.status}`);
          }
        }

        const humanRes = humanSolve(entry.puzzle, { recordSteps: false });
        if (
          humanRes.hasContradiction ||
          humanRes.maxTech !== entry.maxTech ||
          humanRes.score !== entry.score ||
          humanRes.flag !== entry.flag
        ) {
          ratingRoundTripPassed = false;
          if (failures.length < 10) {
            failures.push(
              `${task.tier}[${i}]: rating mismatch stored=(${entry.maxTech},${entry.score},${entry.flag}) vs actual=(${humanRes.maxTech},${humanRes.score},${humanRes.flag},contradiction=${humanRes.hasContradiction})`,
            );
          }
        }

        // Strict tier clue, level, and flag constraints (hard strictly 19-23!)
        let inRange = true;
        if (task.tier === 'easy') {
          inRange =
            clues >= 32 &&
            clues <= 38 &&
            humanRes.flag === 'L' &&
            humanRes.maxLevel >= 1 &&
            humanRes.maxLevel <= 2;
        } else if (task.tier === 'medium') {
          inRange =
            clues >= 24 &&
            clues <= 30 &&
            humanRes.flag === 'L' &&
            humanRes.maxLevel >= 3 &&
            humanRes.maxLevel <= 5;
        } else if (task.tier === 'hard') {
          inRange =
            clues >= 19 &&
            clues <= 23 &&
            humanRes.flag === 'L' &&
            humanRes.maxLevel >= 6 &&
            humanRes.maxLevel <= 10;
        } else if (task.tier === 'clue17') {
          inRange =
            clues === 17 &&
            (humanRes.flag === 'G' || humanRes.maxLevel >= 3);
        }

        if (!inRange) {
          rangeChecksPassed = false;
          if (failures.length < 10) {
            failures.push(
              `${task.tier}[${i}]: out of range clues=${clues}, maxLevel=${humanRes.maxLevel}, flag=${humanRes.flag}`,
            );
          }
        }
      }

      if (task.entries.length === 0) {
        clueMin = 0;
        scoreMin = 0;
      }

      return {
        uniqueSolutionsPassed,
        ratingRoundTripPassed,
        rangeChecksPassed,
        clueMin,
        clueMax,
        scoreMin,
        scoreMax,
        logicalCount,
        guessCount,
        techDistribution,
        failures,
      };
    }
  }
}

if (parentPort) {
  const port = parentPort;
  port.on('message', (msg: { readonly id: number; readonly task: WorkerTask }) => {
    try {
      const result = executeWorkerTask(msg.task);
      port.postMessage({ id: msg.id, result });
    } catch (err) {
      port.postMessage({
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
