import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_CANDIDATES,
  DIGIT_BIT,
  PEERS,
  POPCOUNT_512,
  UNITS,
  computePureLegalCandidates,
  extractDrillEndgame,
  findContradictionChain,
  findContradictionChainForCell,
  parsePuzzle,
  type ContradictionChain,
} from '../src/core/index.ts';

const PACKS_DIR = path.resolve(process.cwd(), 'public/packs');

function loadPackPuzzles(filename: string, limit: number): string[] {
  const raw = fs.readFileSync(path.join(PACKS_DIR, filename), 'utf8').trim();
  return raw
    .split(/\r?\n/)
    .slice(0, limit)
    .map((line) => line.split('|')[0]!);
}

/**
 * Independently replays a pruned contradiction chain on a fresh copy of `grid`
 * and asserts that executing its steps genuinely triggers `chain.contradiction`.
 */
function assertChainTriggersContradiction(gridIn: Uint8Array, chain: ContradictionChain): void {
  const grid = new Uint8Array(gridIn);
  const cand = computePureLegalCandidates(grid);

  for (let i = 0; i < chain.steps.length; i++) {
    const step = chain.steps[i]!;
    expect(grid[step.cell]).toBe(0);
    const bit = DIGIT_BIT[step.digit]!;
    expect((cand[step.cell]! & bit) !== 0).toBe(true);
    for (const parentIdx of step.causedBy) {
      expect(parentIdx).toBeGreaterThanOrEqual(0);
      expect(parentIdx).toBeLessThan(i);
    }

    // Strictly verify that every forced step genuinely satisfies Naked Single or Hidden Single
    if (i === 0) {
      expect(step.reason).toBe('assume');
      expect(POPCOUNT_512[cand[step.cell]!]).toBe(2);
    } else if (step.reason === 'naked-single') {
      expect(POPCOUNT_512[cand[step.cell]!]).toBe(1);
    } else {
      expect(step.unitType).toBeDefined();
      expect(step.unitIndex).toBeDefined();
      const uOffset = step.unitType === 'row' ? 0 : step.unitType === 'col' ? 9 : 18;
      const unitCells = UNITS[uOffset + step.unitIndex!]!;
      let legalSlots = 0;
      for (const c of unitCells) {
        if (grid[c] === 0 && (cand[c]! & bit) !== 0) {
          legalSlots++;
        }
      }
      expect(legalSlots).toBe(1);
    }

    grid[step.cell] = step.digit;
    cand[step.cell] = 0;
    const clearBit = ~bit;
    for (const peer of PEERS[step.cell]!) {
      cand[peer]! &= clearBit;
    }
  }

  const { contradiction } = chain;
  if (contradiction.kind === 'empty-cell') {
    expect(contradiction.cell).toBeDefined();
    expect(grid[contradiction.cell!]).toBe(0);
    expect(cand[contradiction.cell!]).toBe(0);
  } else {
    expect(contradiction.unitType).toBeDefined();
    expect(contradiction.unitIndex).toBeDefined();
    expect(contradiction.digit).toBeDefined();
    const uOffset =
      contradiction.unitType === 'row' ? 0 : contradiction.unitType === 'col' ? 9 : 18;
    const cells = UNITS[uOffset + contradiction.unitIndex!]!;
    const bit = DIGIT_BIT[contradiction.digit!]!;
    let placedOrLegal = 0;
    for (const c of cells) {
      if (grid[c] === contradiction.digit) placedOrLegal |= bit;
      else if (grid[c] === 0 && (cand[c]! & bit) !== 0) placedOrLegal |= bit;
    }
    expect(placedOrLegal & bit).toBe(0);
  }
}

describe('forcing-chain core engine', () => {
  it('returns null gracefully on conflicting, contradictory, or already-solved boards', () => {
    const solved =
      '534678912672195348198342567859761423426853791713924856961537284287419635345286179';
    expect(findContradictionChain(solved)).toBeNull();

    // Duplicate 5 in row 1
    const conflicting = '55' + '0'.repeat(79);
    expect(findContradictionChain(conflicting)).toBeNull();

    // Cell 0 has 0 candidates without duplicate conflicts (R1 has 1..8, R2C1=9)
    const contra = new Uint8Array(81);
    for (let c = 1; c < 9; c++) contra[c] = c;
    contra[9] = 9;
    expect(findContradictionChain(contra)).toBeNull();
  });

  it('extracts valid, fast, causally-pruned drill endgames across 50 hard & 50 clue17 puzzles', () => {
    const hardPuzzles = loadPackPuzzles('hard.txt', 50);
    const clue17Puzzles = loadPackPuzzles('clue17.txt', 50);

    const t0 = performance.now();
    let shortCount = 0;
    let mediumCount = 0;
    let clue17Count = 0;

    for (const puzzle of hardPuzzles) {
      const shortEg = extractDrillEndgame(puzzle, 'short');
      if (shortEg) {
        shortCount++;
        expect(shortEg.directSingleCells.size).toBe(0);
        expect(shortEg.chain.depth).toBeGreaterThanOrEqual(2);
        expect(shortEg.chain.depth).toBeLessThanOrEqual(3);
        expect(shortEg.solution[shortEg.chain.startCell]).toBe(shortEg.chain.provenDigit);
        assertChainTriggersContradiction(shortEg.grid, shortEg.chain);
      }

      const medEg = extractDrillEndgame(puzzle, 'medium');
      if (medEg) {
        mediumCount++;
        expect(medEg.directSingleCells.size).toBe(0);
        expect(medEg.chain.depth).toBeGreaterThanOrEqual(4);
        expect(medEg.chain.depth).toBeLessThanOrEqual(5);
        expect(medEg.solution[medEg.chain.startCell]).toBe(medEg.chain.provenDigit);
        assertChainTriggersContradiction(medEg.grid, medEg.chain);
      }
    }

    for (const puzzle of clue17Puzzles) {
      const c17Eg = extractDrillEndgame(puzzle, 'clue17');
      if (c17Eg) {
        clue17Count++;
        expect(c17Eg.directSingleCells.size).toBe(0);
        expect(c17Eg.chain.depth).toBeGreaterThanOrEqual(2);
        expect(c17Eg.chain.depth).toBeLessThanOrEqual(5);
        expect(c17Eg.solution[c17Eg.chain.startCell]).toBe(c17Eg.chain.provenDigit);
        assertChainTriggersContradiction(c17Eg.grid, c17Eg.chain);
      }
    }

    const totalExtractions = hardPuzzles.length * 2 + clue17Puzzles.length;
    const avgMs = (performance.now() - t0) / totalExtractions;

    expect(shortCount).toBeGreaterThanOrEqual(30);
    expect(mediumCount).toBeGreaterThanOrEqual(30);
    expect(clue17Count).toBeGreaterThanOrEqual(40);
    expect(avgMs).toBeLessThan(5);
  });

  it('finds a targeted contradiction chain for a specific bivalue startCell', () => {
    const hardPuzzles = loadPackPuzzles('hard.txt', 20);
    const eg = hardPuzzles
      .map((p) => extractDrillEndgame(p, 'short'))
      .find((item) => item !== null);
    expect(eg).toBeDefined();
    if (!eg) return;

    const targeted = findContradictionChainForCell(eg.grid, eg.chain.startCell, {
      initialCandidates: eg.candidates,
      minDepth: 1,
      maxDepth: 5,
    });
    expect(targeted).not.toBeNull();
    expect(targeted!.startCell).toBe(eg.chain.startCell);
    expect(targeted!.provenDigit).toBe(eg.solution[eg.chain.startCell]);
    assertChainTriggersContradiction(eg.grid, targeted!);

    // Non-bivalue or already filled cell returns null
    const givenCell = eg.grid.findIndex((v) => v !== 0);
    expect(givenCell).toBeGreaterThanOrEqual(0);
    expect(findContradictionChainForCell(eg.grid, givenCell)).toBeNull();
  });

  it('ensures every candidate mask stays within 9-bit ALL_CANDIDATES', () => {
    const puzzle = loadPackPuzzles('clue17.txt', 1)[0]!;
    const grid = parsePuzzle(puzzle)!;
    const cand = computePureLegalCandidates(grid);
    for (let i = 0; i < 81; i++) {
      expect(cand[i]! & ~ALL_CANDIDATES).toBe(0);
    }
  });
});
