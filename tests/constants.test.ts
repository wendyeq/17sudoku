import { describe, expect, it } from 'vitest';
import {
  ALL_CANDIDATES,
  BOX_CELLS,
  BOX_OF,
  CELL_UNITS,
  COL_CELLS,
  COL_OF,
  DIGIT_BIT,
  GRID_SIZE,
  LOWEST_DIGIT_512,
  PEERS,
  POPCOUNT_512,
  ROW_CELLS,
  ROW_OF,
  TECHNIQUE_INFO,
  TECHNIQUE_ORDER,
  UNITS,
  arePeers,
  cellLabel,
  maskToDigits,
} from '../src/core/constants.ts';

describe('constants', () => {
  it('defines valid 81-cell geometry, 27 units, and 20 symmetric peers per cell', () => {
    expect(GRID_SIZE).toBe(81);
    expect(ALL_CANDIDATES).toBe(0x1ff);
    expect(UNITS).toHaveLength(27);
    expect(ROW_CELLS).toHaveLength(9);
    expect(COL_CELLS).toHaveLength(9);
    expect(BOX_CELLS).toHaveLength(9);

    for (const unit of UNITS) {
      expect(unit).toHaveLength(9);
      expect(new Set(unit).size).toBe(9);
    }

    for (let i = 0; i < 81; i++) {
      expect(PEERS[i]).toHaveLength(20);
      expect(PEERS[i]).not.toContain(i);
      expect(arePeers(i, i)).toBe(false);

      const [rU, cU, bU] = CELL_UNITS[i]!;
      expect(UNITS[rU]).toContain(i);
      expect(UNITS[cU]).toContain(i);
      expect(UNITS[bU]).toContain(i);
      expect(ROW_OF[i]).toBe(Math.floor(i / 9));
      expect(COL_OF[i]).toBe(i % 9);
      expect(BOX_OF[i]).toBe(Math.floor(ROW_OF[i]! / 3) * 3 + Math.floor(COL_OF[i]! / 3));

      for (const p of PEERS[i]!) {
        expect(arePeers(i, p)).toBe(true);
        expect(arePeers(p, i)).toBe(true);
      }
    }
  });

  it('precomputes exact POPCOUNT_512 and LOWEST_DIGIT_512 for all 512 masks', () => {
    expect(POPCOUNT_512[0]).toBe(0);
    expect(LOWEST_DIGIT_512[0]).toBe(0);
    for (let mask = 1; mask < 512; mask++) {
      const digits = maskToDigits(mask);
      expect(POPCOUNT_512[mask]).toBe(digits.length);
      expect(LOWEST_DIGIT_512[mask]).toBe(digits[0]);
      let rebuilt = 0;
      for (const d of digits) rebuilt |= DIGIT_BIT[d]!;
      expect(rebuilt).toBe(mask);
    }
  });

  it('defines exact technique weights, levels, and strict rank order', () => {
    expect(TECHNIQUE_ORDER).toEqual([
      'NS',
      'HS_BOX',
      'HS_LINE',
      'LOCKED',
      'NP',
      'HP',
      'NT',
      'HT',
      'XW',
      'XYW',
      'SF',
      'GUESS',
    ]);
    expect(TECHNIQUE_INFO.NS.weight).toBe(1);
    expect(TECHNIQUE_INFO.HS_BOX.weight).toBe(2);
    expect(TECHNIQUE_INFO.HS_LINE.weight).toBe(3);
    expect(TECHNIQUE_INFO.LOCKED.weight).toBe(10);
    expect(TECHNIQUE_INFO.NP.weight).toBe(15);
    expect(TECHNIQUE_INFO.HP.weight).toBe(20);
    expect(TECHNIQUE_INFO.NT.weight).toBe(25);
    expect(TECHNIQUE_INFO.HT.weight).toBe(35);
    expect(TECHNIQUE_INFO.XW.weight).toBe(50);
    expect(TECHNIQUE_INFO.XYW.weight).toBe(65);
    expect(TECHNIQUE_INFO.SF.weight).toBe(80);
    expect(TECHNIQUE_INFO.GUESS.level).toBe(99);

    for (let i = 1; i < TECHNIQUE_ORDER.length; i++) {
      const prev = TECHNIQUE_INFO[TECHNIQUE_ORDER[i - 1]!];
      const curr = TECHNIQUE_INFO[TECHNIQUE_ORDER[i]!];
      expect(curr.rank).toBeGreaterThan(prev.rank);
      expect(curr.level).toBeGreaterThanOrEqual(prev.level);
    }

    expect(cellLabel(0)).toBe('R1C1');
    expect(cellLabel(80)).toBe('R9C9');
  });
});
