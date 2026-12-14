import { DIFFICULTY_TIERS } from '../../core/constants.ts';
import type { DifficultyTier } from '../../core/types.ts';
import { createEmptyPlayedMap, type PlayedIndexMap } from './board-state.ts';

/**
 * Maximum puzzle index bit capacity per tier (128 bytes raw, ~172 chars Base64),
 * comfortably covering 1,000-puzzle packs with headroom while guarding against malformed input.
 */
export const DEFAULT_MAX_INDEX = 1024;

export type PlayedCycleMap = Record<DifficultyTier, number>;

export interface PlayedProgress {
  readonly indices: PlayedIndexMap;
  readonly cycles: PlayedCycleMap;
}

export interface SerializedPlayedV2 {
  readonly version: 2;
  readonly tiers: Record<DifficultyTier, string>;
  readonly cycles: PlayedCycleMap;
}

export function createEmptyCycles(): PlayedCycleMap {
  return {
    easy: 0,
    medium: 0,
    hard: 0,
    clue17: 0,
  };
}

export function createEmptyPlayedProgress(): PlayedProgress {
  return {
    indices: createEmptyPlayedMap(),
    cycles: createEmptyCycles(),
  };
}

function normalizeCycle(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && Number.isSafeInteger(value)) {
    return value;
  }
  return 0;
}

function normalizeIndices(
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

export function normalizePlayedProgress(
  progress: PlayedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): PlayedProgress {
  const indices: Record<DifficultyTier, number[]> = {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
  const cycles = createEmptyCycles();
  for (const tier of DIFFICULTY_TIERS) {
    indices[tier] = normalizeIndices(progress.indices[tier], maxBits);
    cycles[tier] = normalizeCycle(progress.cycles[tier]);
  }
  return { indices, cycles };
}

export function encodeIndicesToBase64(
  indices: readonly number[],
  maxBits: number = DEFAULT_MAX_INDEX,
): string {
  let maxIdx = -1;
  for (const idx of indices) {
    if (Number.isInteger(idx) && idx >= 0 && idx < maxBits && idx > maxIdx) {
      maxIdx = idx;
    }
  }
  if (maxIdx < 0) return '';

  const bytes = new Uint8Array(Math.floor(maxIdx / 8) + 1);
  for (const idx of indices) {
    if (Number.isInteger(idx) && idx >= 0 && idx <= maxIdx) {
      bytes[idx >> 3]! |= 1 << (idx & 7);
    }
  }

  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

export function decodeBase64ToIndices(
  b64: string,
  maxBits: number = DEFAULT_MAX_INDEX,
): number[] {
  if (!b64) return [];
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    return [];
  }

  const out: number[] = [];
  for (let byteIdx = 0; byteIdx < bin.length; byteIdx++) {
    const baseIdx = byteIdx << 3;
    if (baseIdx >= maxBits) break;
    const byte = bin.charCodeAt(byteIdx);
    if (byte === 0) continue;
    for (let bit = 0; bit < 8; bit++) {
      const idx = baseIdx + bit;
      if (idx < maxBits && (byte & (1 << bit)) !== 0) {
        out.push(idx);
      }
    }
  }
  return out;
}

export function serializePlayedV2(
  progress: PlayedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): SerializedPlayedV2 {
  const tiers = {} as Record<DifficultyTier, string>;
  const cycles = createEmptyCycles();
  for (const tier of DIFFICULTY_TIERS) {
    tiers[tier] = encodeIndicesToBase64(progress.indices[tier] ?? [], maxBits);
    cycles[tier] = normalizeCycle(progress.cycles[tier]);
  }
  return {
    version: 2,
    tiers,
    cycles,
  };
}

export function decodePlayedProgress(
  raw: unknown,
  maxBits: number = DEFAULT_MAX_INDEX,
): PlayedProgress | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Partial<SerializedPlayedV2>;
  if (data.version !== 2) return null;
  if (typeof data.tiers !== 'object' || data.tiers === null) return null;

  const indices: Record<DifficultyTier, number[]> = {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
  const cycles = createEmptyCycles();
  for (const tier of DIFFICULTY_TIERS) {
    const encoded = data.tiers[tier];
    indices[tier] = typeof encoded === 'string' ? decodeBase64ToIndices(encoded, maxBits) : [];
    cycles[tier] = normalizeCycle(data.cycles?.[tier]);
  }
  return { indices, cycles };
}

/**
 * Merges two PlayedProgress snapshots per difficulty tier:
 * - Higher cycle wins (prevents stale offline devices from resurrecting a wrapped full bitset)
 * - Same cycle takes the sorted set union (bitwise OR semantics)
 */
export function mergePlayedProgress(
  a: PlayedProgress,
  b: PlayedProgress,
  maxBits: number = DEFAULT_MAX_INDEX,
): PlayedProgress {
  const indices: Record<DifficultyTier, number[]> = {
    easy: [],
    medium: [],
    hard: [],
    clue17: [],
  };
  const cycles = createEmptyCycles();
  for (const tier of DIFFICULTY_TIERS) {
    const ca = normalizeCycle(a.cycles[tier]);
    const cb = normalizeCycle(b.cycles[tier]);
    if (ca > cb) {
      cycles[tier] = ca;
      indices[tier] = normalizeIndices(a.indices[tier], maxBits);
    } else if (cb > ca) {
      cycles[tier] = cb;
      indices[tier] = normalizeIndices(b.indices[tier], maxBits);
    } else {
      cycles[tier] = ca;
      indices[tier] = normalizeIndices(
        [...(a.indices[tier] ?? []), ...(b.indices[tier] ?? [])],
        maxBits,
      );
    }
  }
  return { indices, cycles };
}

export function arePlayedProgressEqual(a: PlayedProgress, b: PlayedProgress): boolean {
  for (const tier of DIFFICULTY_TIERS) {
    if (a.cycles[tier] !== b.cycles[tier]) return false;
    const listA = a.indices[tier];
    const listB = b.indices[tier];
    if (listA.length !== listB.length) return false;
    for (let i = 0; i < listA.length; i++) {
      if (listA[i] !== listB[i]) return false;
    }
  }
  return true;
}
