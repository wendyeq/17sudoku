export type Digit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type CellValue = 0 | Digit;

export type TechniqueCode =
  | 'NS'
  | 'HS_BOX'
  | 'HS_LINE'
  | 'LOCKED'
  | 'NP'
  | 'HP'
  | 'NT'
  | 'HT'
  | 'XW'
  | 'XYW'
  | 'SF'
  | 'GUESS';

export type TechniqueLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 99;

export type SolveFlag = 'L' | 'G';

export type DifficultyTier = 'easy' | 'medium' | 'hard' | 'clue17';

export type SudokuVariant = 'classic' | 'diagonal';

export type DiagonalTier = 'easy' | 'medium' | 'hard';

export type UnitType = 'row' | 'col' | 'box' | 'diag';

export interface TechniqueMeta {
  readonly code: TechniqueCode;
  readonly level: TechniqueLevel;
  readonly rank: number;
  readonly weight: number;
  readonly name: string;
}

export interface PlacementAction {
  readonly cell: number;
  readonly digit: Digit;
}

export interface EliminationAction {
  readonly cell: number;
  readonly digits: readonly Digit[];
}

export interface SolveStep {
  readonly technique: TechniqueCode;
  readonly level: TechniqueLevel;
  readonly weight: number;
  readonly unitType?: UnitType;
  readonly unitIndex?: number;
  readonly focusCells: readonly number[];
  readonly digits: readonly Digit[];
  readonly placements: readonly PlacementAction[];
  readonly eliminations: readonly EliminationAction[];
  readonly explanation: string;
}

export type BitSolveStatus = 'unique' | 'found' | 'multiple' | 'none' | 'invalid';

export interface BitSolveResult {
  readonly status: BitSolveStatus;
  readonly solutionCount: number;
  readonly solution: Uint8Array | null;
  readonly solutionString: string | null;
  readonly error?: string;
}

export interface BitSolveOptions {
  readonly limit?: number;
  readonly variant?: SudokuVariant;
}

export interface HumanSolveOptions {
  readonly variant?: SudokuVariant;
  readonly recordSteps?: boolean;
  readonly maxSteps?: number;
  readonly stopOnFirstStep?: boolean;
  readonly stopOnFirstPlacement?: boolean;
  readonly initialCandidates?: Uint16Array;
}

export interface HumanSolveResult {
  readonly solved: boolean;
  readonly requiresGuess: boolean;
  readonly hasContradiction: boolean;
  readonly contradictionCells: readonly number[];
  readonly flag: SolveFlag;
  readonly maxTech: TechniqueCode;
  readonly maxLevel: TechniqueLevel;
  readonly score: number;
  readonly techCounts: Record<TechniqueCode, number>;
  readonly steps: readonly SolveStep[];
  readonly finalGrid: Uint8Array;
  readonly finalCandidates: Uint16Array;
  readonly stuckCellCount: number;
  readonly bottleneckCells: readonly number[];
}

export type HumanHintResult =
  | {
      readonly status: 'step';
      readonly step: SolveStep;
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'solved';
    }
  | {
      readonly status: 'stuck';
      readonly bottleneckCells: readonly number[];
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'contradiction';
      readonly contradictionCells: readonly number[];
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'conflict';
      readonly conflictCells: readonly number[];
      readonly message: string;
    };

export type PlacementChainResult =
  | {
      readonly status: 'placement';
      readonly steps: readonly SolveStep[];
      readonly eliminationSteps: readonly SolveStep[];
      readonly placementStep: SolveStep;
      readonly placement: PlacementAction;
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'solved';
      readonly steps: readonly SolveStep[];
    }
  | {
      readonly status: 'stuck';
      readonly steps: readonly SolveStep[];
      readonly bottleneckCells: readonly number[];
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'contradiction';
      readonly steps: readonly SolveStep[];
      readonly contradictionCells: readonly number[];
      readonly candidates: Uint16Array;
    }
  | {
      readonly status: 'conflict';
      readonly steps: readonly SolveStep[];
      readonly conflictCells: readonly number[];
      readonly message: string;
    };

export interface BoardTransform {
  readonly digitMap: Uint8Array; // length 10: 0 -> 0, 1..9 -> 1..9
  readonly cellMap: Uint8Array; // length 81: oldCell -> newCell
  readonly transpose: boolean;
}

export interface PackEntry {
  readonly puzzle: string;
  readonly maxTech: TechniqueCode;
  readonly score: number;
  readonly flag: SolveFlag;
}

export interface PackTierManifest {
  readonly tier: DifficultyTier;
  readonly file: string;
  readonly count: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly clueRange: readonly [number, number];
  readonly levelRange: readonly [number, number];
  readonly logicalCount: number;
  readonly guessCount: number;
  readonly minScore: number;
  readonly maxScore: number;
}

export interface PackManifest {
  readonly version: number;
  readonly format: 'pack-a-v1';
  readonly generatedAt: string;
  readonly seed: number;
  readonly totalPuzzles: number;
  readonly tiers: Record<DifficultyTier, PackTierManifest>;
}

export interface DiagonalTierManifest {
  readonly tier: DiagonalTier;
  readonly file: string;
  readonly count: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly clueRange: readonly [number, number];
  readonly levelRange: readonly [number, number];
  readonly logicalCount: number;
  readonly guessCount: number;
  readonly minScore: number;
  readonly maxScore: number;
}

export interface DiagonalManifest {
  readonly version: number;
  readonly format: 'pack-a-v1';
  readonly variant: 'diagonal';
  readonly generatedAt: string;
  readonly seed: number;
  readonly totalPuzzles: number;
  readonly tiers: Record<DiagonalTier, DiagonalTierManifest>;
}

export type ChainLinkReason =
  | 'assume'
  | 'naked-single'
  | 'hidden-box'
  | 'hidden-row'
  | 'hidden-col'
  | 'hidden-diag';

export interface ChainInferenceStep {
  readonly cell: number;
  readonly digit: Digit;
  readonly reason: ChainLinkReason;
  readonly unitType?: UnitType;
  readonly unitIndex?: number;
  readonly causedBy: readonly number[];
}

export type ChainContradictionKind = 'empty-cell' | 'unit-missing-digit';

export interface ChainContradiction {
  readonly kind: ChainContradictionKind;
  readonly cell?: number;
  readonly unitType?: UnitType;
  readonly unitIndex?: number;
  readonly digit?: Digit;
  readonly cells: readonly number[];
}

export interface ContradictionChain {
  readonly startCell: number;
  readonly startCandidates: readonly [Digit, Digit];
  readonly assumedDigit: Digit;
  readonly provenDigit: Digit;
  readonly steps: readonly ChainInferenceStep[];
  readonly depth: number;
  readonly contradiction: ChainContradiction;
  readonly explanation: string;
}

export interface ContradictionChainOptions {
  readonly variant?: SudokuVariant;
  readonly maxDepth?: number;
  readonly minDepth?: number;
  readonly initialCandidates?: Uint16Array;
  readonly startCell?: number;
}

export type DrillLevel = 'short' | 'medium' | 'clue17';

export interface DrillEndgame {
  readonly sourcePuzzle: string;
  readonly grid: Uint8Array;
  readonly solution: Uint8Array;
  readonly candidates: Uint16Array;
  readonly bivalueCells: readonly number[];
  readonly chain: ContradictionChain;
  readonly emptyCount: number;
  readonly directSingleCells: ReadonlySet<number>;
}
