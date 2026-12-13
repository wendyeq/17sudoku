import {
  DEFAULT_MAX_INDEX,
  decodeBase64ToIndices,
  encodeIndicesToBase64,
} from './played-bitset.ts';

export interface SolvedProgress {
  readonly clue17: readonly number[];
}

export interface SerializedSolvedV1 {
  readonly version: 1;
  readonly clue17: string;
}

export function createEmptySolvedProgress(): SolvedProgress {
  return {
    clue17: [],
  };
}

function normalizeSolvedIndices(
  indices: readonly number[] | undefined,
  maxBits: number = DEFAULT_MAX_INDEX,
): number[] {
  if (!Array.isArray(indices) || indices.length === 0) return [];
  const seen = new Set<number>();
  for (const idx of indices) {
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < maxBits) {
      seen.add(idx);
    }
  }
  return Array.from(seen).sort((x, y) => x - y);
}

export function normalizeSolvedProgress(
  progress: SolvedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): SolvedProgress {
  return {
    clue17: normalizeSolvedIndices(progress.clue17, maxBits),
  };
}

export function serializeSolvedV1(
  progress: SolvedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): SerializedSolvedV1 {
  return {
    version: 1,
    clue17: encodeIndicesToBase64(progress.clue17 ?? [], maxBits),
  };
}

export function decodeSolvedProgress(
  raw: unknown,
  maxBits: number = DEFAULT_MAX_INDEX,
): SolvedProgress | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const data = raw as Partial<SerializedSolvedV1>;
  if (data.version !== 1) return null;
  if (typeof data.clue17 !== 'string') return null;

  return {
    clue17: decodeBase64ToIndices(data.clue17, maxBits),
  };
}

/**
 * Adds a solved 17-clue puzzle index idempotently.
 * Returns the same reference when the index is invalid or already present.
 */
export function addSolvedClue17Index(
  progress: SolvedProgress,
  puzzleIndex: number,
  maxBits: number = DEFAULT_MAX_INDEX,
): SolvedProgress {
  if (!Number.isInteger(puzzleIndex) || puzzleIndex < 0 || puzzleIndex >= maxBits) {
    return progress;
  }
  if (progress.clue17.includes(puzzleIndex)) {
    return progress;
  }
  return {
    clue17: [...progress.clue17, puzzleIndex].sort((x, y) => x - y),
  };
}

/**
 * Idempotently merges two SolvedProgress snapshots via sorted set union (bitwise OR).
 */
export function mergeSolvedProgress(
  a: SolvedProgress,
  b: SolvedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): SolvedProgress {
  return {
    clue17: normalizeSolvedIndices([...(a.clue17 ?? []), ...(b.clue17 ?? [])], maxBits),
  };
}

export function areSolvedProgressEqual(a: SolvedProgress, b: SolvedProgress): boolean {
  if (a.clue17.length !== b.clue17.length) return false;
  for (let i = 0; i < a.clue17.length; i++) {
    if (a.clue17[i] !== b.clue17[i]) return false;
  }
  return true;
}
