import type { DifficultyTier, SolveFlag, TechniqueCode, TechniqueLevel } from '../core/types.ts';

export interface PipelineOptions {
  readonly inputPath: string;
  readonly artifactsDir: string;
  readonly packsDir: string;
  readonly seed: number;
  readonly sample?: number;
  readonly workers: number;
  readonly targetPerTier?: number;
}

export interface Stage1Record {
  readonly source_id: number;
  readonly puzzle: string;
  readonly solution: string;
  readonly clues: number;
}

export interface Stage1Stats {
  readonly totalLines: number;
  readonly validCount: number;
  readonly invalidFormatCount: number;
  readonly noSolutionCount: number;
  readonly multipleSolutionCount: number;
  readonly elapsedMs: number;
}

export interface Stage2Record extends Stage1Record {
  readonly maxTech: TechniqueCode;
  readonly maxLevel: TechniqueLevel;
  readonly flag: SolveFlag;
  readonly score: number;
  readonly techCounts: Record<TechniqueCode, number>;
  readonly stuckCellCount: number;
}

export interface Stage2Stats {
  readonly totalRated: number;
  readonly logicalCount: number;
  readonly guessCount: number;
  readonly elapsedMs: number;
  readonly byTech: Record<
    TechniqueCode,
    { count: number; minScore: number; maxScore: number; medianScore: number; p90Score: number }
  >;
  readonly byLevel: Record<number, number>;
  readonly totalTechniqueSteps: Record<TechniqueCode, number>;
}

export interface SelectedPuzzleRecord {
  readonly tier: DifficultyTier;
  readonly source_id: number;
  readonly puzzle: string;
  readonly maxTech: TechniqueCode;
  readonly maxLevel: TechniqueLevel;
  readonly flag: SolveFlag;
  readonly score: number;
  readonly clues: number;
  readonly addedClues: number;
  readonly rawMaxTech: TechniqueCode;
  readonly rawMaxLevel: TechniqueLevel;
}

export interface Stage3Stats {
  readonly inputCount: number;
  readonly dedupedCount: number;
  readonly removedNearDupCount: number;
  readonly targetPerTier: number;
  readonly seed: number;
  readonly elapsedMs: number;
  readonly clue17L6ToL10Count: number;
  readonly clue17L5Count: number;
  readonly clue17L4Count: number;
  readonly clue17L3FallbackCount: number;
  readonly clue17GuessFallbackCount: number;
  readonly hardFromL99Count: number;
  readonly hardFromRawHighCount: number;
  readonly mediumQuotaCounts: {
    readonly LOCKED: number;
    readonly NP: number;
    readonly HP: number;
  };
  readonly easyNsCount: number;
  readonly easyHsCount: number;
  readonly warnings: readonly string[];
  readonly tierCounts: Record<DifficultyTier, number>;
}

export interface Stage4TierVerification {
  readonly tier: DifficultyTier;
  readonly file: string;
  readonly count: number;
  readonly bytes: number;
  readonly maxBytes: number;
  readonly sha256: string;
  readonly sha256Passed: boolean;
  readonly withinSizeLimit: boolean;
  readonly uniqueSolutionsPassed: boolean;
  readonly ratingRoundTripPassed: boolean;
  readonly rangeChecksPassed: boolean;
  readonly maxPairOverlap: number;
  readonly nearDupPairs: number;
  readonly clueMin: number;
  readonly clueMax: number;
  readonly scoreMin: number;
  readonly scoreMax: number;
  readonly logicalCount: number;
  readonly guessCount: number;
  readonly techDistribution: Record<TechniqueCode, number>;
}

export interface Stage4Stats {
  readonly totalExported: number;
  readonly uniqueSourceIds: number;
  readonly duplicateSourceIds: number;
  readonly globalDuplicatePuzzles: number;
  readonly allPassed: boolean;
  readonly elapsedMs: number;
  readonly tiers: Record<DifficultyTier, Stage4TierVerification>;
}
