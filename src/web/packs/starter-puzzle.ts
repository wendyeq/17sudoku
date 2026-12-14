import type { PackEntry } from '../../core/types.ts';

export interface StarterPuzzle {
  readonly tier: 'easy';
  readonly puzzleIndex: 0;
  readonly entry: PackEntry;
  readonly solution: string;
}

/**
 * Embedded first puzzle from public/packs/easy.txt (index 0) with its
 * precomputed 81-char solution so brand-new users can start playing on frame 1
 * without waiting for network fetches, SHA-256 verification, IndexedDB, or the solver.
 */
export const STARTER_EASY_PUZZLE: StarterPuzzle = {
  tier: 'easy',
  puzzleIndex: 0,
  entry: {
    puzzle:
      '000020800000300007638701002301000600045210309000040508050080000100400035070630281',
    maxTech: 'NS',
    score: 47,
    flag: 'L',
  },
  solution:
    '917524863524368197638791452391857624845216379762943518253189746186472935479635281',
};

export const STARTUP_TIMEOUTS_MS = {
  bootFallback: 6000,
  manifestFetch: 4000,
  swNavigate: 2500,
  indexedDbOp: 1500,
} as const;
