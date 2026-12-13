import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  countClues,
  decodeManifest,
  decodePack,
  hasUniqueSolution,
  humanSolve,
} from '../src/core/index.ts';
import type { DifficultyTier } from '../src/core/types.ts';
import {
  DAILY_EPOCH_DATE_KEY,
  buildDailyEntry,
  formatDailyIssueTag,
  getDailyIssueNumber,
  getLocalDateKey,
  getPreviousDateKey,
  hashDateKey,
  pickDailyFromEntries,
  selectDailyChallenge,
} from '../src/web/packs/daily.ts';
import {
  loadTierPack,
  resetMemoryPackCache,
  sha256Hex,
} from '../src/web/packs/loader.ts';
import { MemoryStorageAdapter } from '../src/web/storage/adapter.ts';

const PACKS_DIR = resolve(process.cwd(), 'public/packs');
const MANIFEST_JSON = readFileSync(resolve(PACKS_DIR, 'pack-index.json'), 'utf8');
const MANIFEST = decodeManifest(MANIFEST_JSON);

function readPackEntries(tier: DifficultyTier) {
  const raw = readFileSync(resolve(PACKS_DIR, MANIFEST.tiers[tier].file), 'utf8');
  return decodePack(raw);
}

describe('daily challenge & pack loader', () => {
  it('formats local dates and computes previous dates across month/year/leap-year boundaries', () => {
    expect(getLocalDateKey(new Date(2026, 11, 12, 23, 55, 0))).toBe('2026-12-12');
    expect(getLocalDateKey(new Date(2026, 0, 5, 0, 5, 0))).toBe('2026-01-05');
    expect(getPreviousDateKey('2026-01-01')).toBe('2025-12-31');
    expect(getPreviousDateKey('2024-03-01')).toBe('2024-02-29');
    expect(getPreviousDateKey('2026-03-01')).toBe('2026-02-28');
  });

  it('computes 1-based daily issue numbers from epoch and falls back cleanly for pre-epoch or invalid dates', () => {
    expect(DAILY_EPOCH_DATE_KEY).toBe('2026-12-01');
    expect(getDailyIssueNumber('2026-12-01')).toBe(1);
    expect(getDailyIssueNumber('2026-12-13')).toBe(13);
    expect(getDailyIssueNumber('2027-01-01')).toBe(32);
    expect(getDailyIssueNumber('2026-11-30')).toBeNull();
    expect(getDailyIssueNumber('2026-02-30')).toBeNull();

    expect(formatDailyIssueTag('2026-12-13')).toBe('每日 #13');
    expect(formatDailyIssueTag('2026-11-30')).toBe('每日 2026-11-30');
  });

  it('produces identical daily selection and transformed puzzle for the same local date', () => {
    const dateKey = '2026-12-12';
    const selA = selectDailyChallenge(dateKey, MANIFEST);
    const selB = selectDailyChallenge(dateKey, MANIFEST);

    expect(selA).toEqual(selB);
    expect(hashDateKey(dateKey)).toBe(hashDateKey(dateKey));

    const entries = readPackEntries(selA.tier);
    const baseEntry = entries[selA.puzzleIndex]!;
    const dailyA = buildDailyEntry(baseEntry, selA.transformSeed);
    const dailyB = buildDailyEntry(baseEntry, selB.transformSeed);

    expect(dailyA).toEqual(dailyB);
    expect(dailyA.puzzle).not.toBe(baseEntry.puzzle);
    expect(countClues(dailyA.puzzle)).toBe(countClues(baseEntry.puzzle));
    expect(hasUniqueSolution(dailyA.puzzle)).toBe(true);

    // Difficulty & technique are invariant under isomorphic Sudoku transform
    const baseSolve = humanSolve(baseEntry.puzzle, { recordSteps: false });
    const dailySolve = humanSolve(dailyA.puzzle, { recordSteps: false });
    expect(dailySolve.solved).toBe(baseSolve.solved);
    expect(dailySolve.flag).toBe(baseSolve.flag);
    expect(dailySolve.maxTech).toBe(baseSolve.maxTech);
  });

  it('produces distinct puzzles across consecutive dates', () => {
    const easyEntries = readPackEntries('easy');
    const puzzles = new Set<string>();
    for (let day = 1; day <= 20; day++) {
      const dateKey = `2026-12-${String(day).padStart(2, '0')}`;
      const picked = pickDailyFromEntries(dateKey, 'easy', easyEntries);
      puzzles.add(picked.entry.puzzle);
    }
    expect(puzzles.size).toBe(20);
  });

  it('verifies SHA-256 on pack load, serves valid cache hits offline, and invalidates stale cache', async () => {
    resetMemoryPackCache();
    const easyRaw = readFileSync(resolve(PACKS_DIR, 'easy.txt'), 'utf8');
    const actualSha = await sha256Hex(easyRaw);
    expect(actualSha).toBe(MANIFEST.tiers.easy.sha256);

    const cache = new MemoryStorageAdapter();
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      return new Response(easyRaw, { status: 200 });
    };

    // 1. First load fetches from network and populates cache
    const first = await loadTierPack('easy', MANIFEST, { cache, fetchFn: mockFetch });
    expect(first.source).toBe('network');
    expect(first.entries.length).toBe(MANIFEST.tiers.easy.count);
    expect(fetchCalls).toBe(1);

    // 2. After clearing memory cache, second load hits storage cache with 0 network calls
    resetMemoryPackCache();
    const second = await loadTierPack('easy', MANIFEST, { cache, fetchFn: mockFetch });
    expect(second.source).toBe('cache');
    expect(second.entries.length).toBe(MANIFEST.tiers.easy.count);
    expect(fetchCalls).toBe(1);

    // 3. Tampered/stale cache entry fails SHA-256 check and re-fetches from network
    resetMemoryPackCache();
    await cache.set('pack:easy', 'corrupted-stale-pack-content');
    const third = await loadTierPack('easy', MANIFEST, { cache, fetchFn: mockFetch });
    expect(third.source).toBe('network');
    expect(fetchCalls).toBe(2);

    // 4. Corrupted network payload fails SHA-256 verification
    resetMemoryPackCache();
    await cache.remove('pack:easy');
    const badFetch: typeof fetch = async () => new Response('tampered', { status: 200 });
    await expect(
      loadTierPack('easy', MANIFEST, { cache, fetchFn: badFetch }),
    ).rejects.toThrow(/校验失败/);
  });
});
