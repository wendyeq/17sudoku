import { describe, expect, it } from 'vitest';
import {
  decodeManifest,
  decodePack,
  decodePackLine,
  encodeManifest,
  encodePack,
  encodePackLine,
} from '../src/core/pack-codec.ts';
import type { PackEntry, PackManifest } from '../src/core/types.ts';

const P1 =
  '000000010400000000020000000000050407008000300001090000300400200050100000000806000';
const P2 =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
const HASH_A = 'a'.repeat(64);
const HASH_B = '0123456789abcdef'.repeat(4);

describe('pack-codec', () => {
  it('encodes and decodes Scheme A pack lines and multi-line packs', () => {
    const entries: PackEntry[] = [
      { puzzle: P1, maxTech: 'LOCKED', score: 132, flag: 'L' },
      { puzzle: P2, maxTech: 'GUESS', score: 250, flag: 'G' },
    ];

    const line = encodePackLine(entries[0]!);
    expect(line).toBe(`${P1}|LOCKED|132|L`);
    expect(decodePackLine(line)).toEqual(entries[0]);

    const encoded = encodePack(entries);
    expect(encoded.endsWith('\n')).toBe(true);
    expect(decodePack(encoded)).toEqual(entries);
    expect(decodePack(encoded.replace(/\n/g, '\r\n'))).toEqual(entries);
    expect(decodePack('')).toEqual([]);
    expect(encodePack([])).toBe('');
  });

  it('rejects malformed pack entries and lines', () => {
    expect(() => decodePackLine('a|b|c')).toThrow();
    expect(() => decodePackLine('123|NS|10|L')).toThrow();
    expect(() => decodePackLine(`${P1}|UNKNOWN|10|L`)).toThrow();
    expect(() => decodePackLine(`${P1}|NS|-5|L`)).toThrow();
    expect(() => decodePackLine(`${P1}|NS|abc|L`)).toThrow();
    expect(() => decodePackLine(`${P1}|NS|10|X`)).toThrow();
    expect(() => decodePackLine(`${P1}|GUESS|100|L`)).toThrow();
    expect(() => decodePackLine(`${P1}|NS|10|G`)).toThrow();
    expect(() =>
      encodePackLine({ puzzle: P1, maxTech: 'NS', score: -1, flag: 'L' }),
    ).toThrow();
    expect(() =>
      encodePackLine({ puzzle: P1, maxTech: 'GUESS', score: 100, flag: 'L' }),
    ).toThrow();
  });

  it('encodes, validates sha256, and decodes pack-index.json', () => {
    const manifest: PackManifest = {
      version: 1,
      format: 'pack-a-v1',
      generatedAt: '2026-12-12T00:00:00.000Z',
      seed: 20261212,
      totalPuzzles: 4000,
      tiers: {
        easy: {
          tier: 'easy',
          file: 'easy.txt',
          count: 1000,
          bytes: 91000,
          sha256: HASH_A,
          clueRange: [32, 38],
          levelRange: [1, 2],
          logicalCount: 1000,
          guessCount: 0,
          minScore: 45,
          maxScore: 70,
        },
        medium: {
          tier: 'medium',
          file: 'medium.txt',
          count: 1000,
          bytes: 94000,
          sha256: HASH_B,
          clueRange: [24, 30],
          levelRange: [3, 5],
          logicalCount: 1000,
          guessCount: 0,
          minScore: 70,
          maxScore: 220,
        },
        hard: {
          tier: 'hard',
          file: 'hard.txt',
          count: 1000,
          bytes: 95000,
          sha256: HASH_A,
          clueRange: [19, 23],
          levelRange: [6, 10],
          logicalCount: 1000,
          guessCount: 0,
          minScore: 140,
          maxScore: 400,
        },
        clue17: {
          tier: 'clue17',
          file: 'clue17.txt',
          count: 1000,
          bytes: 95000,
          sha256: HASH_B,
          clueRange: [17, 17],
          levelRange: [3, 99],
          logicalCount: 1000,
          guessCount: 0,
          minScore: 110,
          maxScore: 380,
        },
      },
    };

    const json = encodeManifest(manifest);
    expect(decodeManifest(json)).toEqual(manifest);

    // Invalid JSON / mismatched totals / bad version / invalid sha256
    expect(() => decodeManifest('{invalid')).toThrow();
    expect(() =>
      decodeManifest(JSON.stringify({ ...manifest, totalPuzzles: 3999 })),
    ).toThrow();
    expect(() =>
      decodeManifest(JSON.stringify({ ...manifest, version: 2 })),
    ).toThrow();
    expect(() =>
      decodeManifest(
        JSON.stringify({
          ...manifest,
          tiers: {
            ...manifest.tiers,
            easy: { ...manifest.tiers.easy, sha256: 'not-a-sha256' },
          },
        }),
      ),
    ).toThrow(/sha256/);
  });
});
