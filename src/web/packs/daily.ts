import { DIFFICULTY_TIERS } from '../../core/constants.ts';
import { createRng, transformPuzzle } from '../../core/transform.ts';
import type { DifficultyTier, PackEntry, PackManifest } from '../../core/types.ts';

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Epoch date key for Daily Challenge issue numbering (#1 = 2026-12-01).
 */
export const DAILY_EPOCH_DATE_KEY = '2026-12-01';

function parseDateKeyToUtcDay(dateKey: string): number {
  const match = DATE_KEY_RE.exec(dateKey)!;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  return Date.UTC(year, month - 1, day);
}

/**
 * Validates a YYYY-MM-DD local calendar date string (rejects invalid months/days like 2026-02-30).
 */
export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/**
 * Computes the 1-based Daily Challenge issue number from a local calendar date key.
 * Returns null if either date key is invalid or earlier than the epoch date.
 */
export function getDailyIssueNumber(
  dateKey: string,
  epochKey: string = DAILY_EPOCH_DATE_KEY,
): number | null {
  if (!isValidDateKey(dateKey) || !isValidDateKey(epochKey)) return null;
  const targetUtc = parseDateKeyToUtcDay(dateKey);
  const epochUtc = parseDateKeyToUtcDay(epochKey);
  const diffDays = Math.round((targetUtc - epochUtc) / 86_400_000);
  return diffDays >= 0 ? diffDays + 1 : null;
}

/**
 * Formats a daily challenge title prefix ("每日 #13"), falling back to "每日 YYYY-MM-DD"
 * if the date precedes the epoch.
 */
export function formatDailyIssueTag(
  dateKey: string,
  epochKey: string = DAILY_EPOCH_DATE_KEY,
): string {
  const issue = getDailyIssueNumber(dateKey, epochKey);
  return issue !== null ? `每日 #${issue}` : `每日 ${dateKey}`;
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD (never UTC-shifted).
 */
export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns the previous calendar date key (YYYY-MM-DD) using local date arithmetic.
 */
export function getPreviousDateKey(dateKey: string): string {
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) {
    throw new Error(`Invalid dateKey "${dateKey}", expected YYYY-MM-DD`);
  }
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const prev = new Date(year, month - 1, day - 1);
  return getLocalDateKey(prev);
}

/**
 * Deterministic 32-bit FNV-1a hash of a YYYY-MM-DD local date key.
 */
export function hashDateKey(dateKey: string): number {
  if (!DATE_KEY_RE.test(dateKey)) {
    throw new Error(`Invalid dateKey "${dateKey}", expected YYYY-MM-DD`);
  }
  const input = `17sudoku:daily:v1:${dateKey}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export interface DailySelection {
  readonly dateKey: string;
  readonly seed: number;
  readonly tier: DifficultyTier;
  readonly puzzleIndex: number;
  readonly transformSeed: number;
}

/**
 * Deterministically selects the daily challenge tier, puzzle index, and isomorphic
 * transform seed from local YYYY-MM-DD so every offline client gets the exact same puzzle.
 */
export function selectDailyChallenge(
  dateKey: string,
  manifest: PackManifest,
): DailySelection {
  const seed = hashDateKey(dateKey);
  const rng = createRng(seed);

  const availableTiers = DIFFICULTY_TIERS.filter((t) => manifest.tiers[t].count > 0);
  if (availableTiers.length === 0) {
    throw new Error('Manifest has no puzzles available for daily challenge');
  }

  const tier = availableTiers[rng.nextInt(availableTiers.length)]!;
  const count = manifest.tiers[tier].count;
  const puzzleIndex = rng.nextInt(count);
  const transformSeed = rng.nextUint32() || 0x9e3779b9;

  return {
    dateKey,
    seed,
    tier,
    puzzleIndex,
    transformSeed,
  };
}

/**
 * Applies the deterministic isomorphic transform to a base pack entry.
 * Preserves uniqueness and intrinsic logical difficulty (note: scan-order heuristic
 * `score` stays copied from the base entry and is not recomputed on the client).
 */
export function buildDailyEntry(entry: PackEntry, transformSeed: number): PackEntry {
  return {
    ...entry,
    puzzle: transformPuzzle(entry.puzzle, transformSeed),
  };
}

export interface ResolvedDailyPuzzle {
  readonly dateKey: string;
  readonly tier: DifficultyTier;
  readonly puzzleIndex: number;
  readonly transformSeed: number;
  readonly entry: PackEntry;
}

/**
 * Pure helper to deterministically pick and transform a daily puzzle from a single tier's entries.
 */
export function pickDailyFromEntries(
  dateKey: string,
  tier: DifficultyTier,
  entries: readonly PackEntry[],
): ResolvedDailyPuzzle {
  if (entries.length === 0) {
    throw new Error(`No entries available for tier "${tier}"`);
  }
  const seed = hashDateKey(dateKey);
  const rng = createRng(seed);
  const puzzleIndex = rng.nextInt(entries.length);
  const transformSeed = rng.nextUint32() || 0x9e3779b9;
  const baseEntry = entries[puzzleIndex]!;
  return {
    dateKey,
    tier,
    puzzleIndex,
    transformSeed,
    entry: buildDailyEntry(baseEntry, transformSeed),
  };
}
