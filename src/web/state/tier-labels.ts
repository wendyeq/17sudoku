import type { DifficultyTier } from '../../core/types.ts';

export const TIER_LABELS: Readonly<
  Record<DifficultyTier, { readonly zh: string; readonly shortZh: string; readonly en: string }>
> = {
  easy: { zh: '入门', shortZh: '入门', en: 'Easy' },
  medium: { zh: '进阶', shortZh: '进阶', en: 'Medium' },
  hard: { zh: '困难', shortZh: '困难', en: 'Hard' },
  clue17: { zh: '17提示', shortZh: '17提示', en: '17-Clue' },
};
