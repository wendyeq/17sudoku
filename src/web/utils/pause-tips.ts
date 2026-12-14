export interface PauseTip {
  readonly id: string;
  readonly tag: string;
  readonly text: string;
}

export const PAUSE_TIPS: readonly PauseTip[] = [
  {
    id: 'story-mcguire-17',
    tag: '17 的故事',
    text: '2012 年数学家 McGuire 等人借助超级计算机证明：任何拥有唯一解的标准 9×9 数独，至少需要 17 个初始提示数。',
  },
  {
    id: 'story-16-clues',
    tag: '17 的故事',
    text: '16 个提示数永远无法构成唯一解数独——少一格就会出现至少两组可互换的局部结构。',
  },
  {
    id: 'story-49151',
    tag: '17 的故事',
    text: '数学家 Gordon Royle 团队多年搜集并验证了 49,151 道本质不同的 17 提示数独，每一道都像数独世界的化石。',
  },
  {
    id: 'story-isomorphic',
    tag: '17 的故事',
    text: '同一道数独经行列带交换、转置与 1–9 数字重排，可衍生出海量同构盘面，但内在逻辑难度分毫不差。',
  },
  {
    id: 'chain-bivalue-core',
    tag: '双值格反证法',
    text: '卡住时别急着背 Wing 或 Fish：找一个仅剩 2 候选的双值格，假设其一成立，沿必然强链心算 3–5 步，撞上矛盾即直接证伪。',
  },
  {
    id: 'chain-pick-cluster',
    tag: '双值格反证法',
    text: '选反证起点优先挑「双值格簇」：同行、列、宫内有多个双值格且共享候选数时，推演像多米诺骨牌，3 步内就容易出矛盾。',
  },
  {
    id: 'chain-stop-loss',
    tag: '双值格反证法',
    text: '心算反证的铁律是 5 步止损：只推 100% 必然单数，遇到二次分叉或超过 5 步未爆雷立刻换分支或换起点。',
  },
  {
    id: 'tech-l3-locked',
    tag: 'L3 区块排除',
    text: '某数字在一宫内只落在同一行或同一列时，就能把该行或该列落在宫外的同数字候选全部清掉。',
  },
  {
    id: 'tech-l4-np',
    tag: 'L4 显性数对',
    text: '同一行、列或宫里有两格都只剩相同的两个候选数时，这两个数已被它们锁死，同单元其余格可放心消去。',
  },
  {
    id: 'tech-l5-hp',
    tag: 'L5 隐性数对',
    text: '若某两个数字在一个单元里只共同出现在两格中，这两格里夹带的其他多余候选数都可以直接删去。',
  },
  {
    id: 'tech-l6-nt',
    tag: 'L6 显性三数组',
    text: '三格各自的候选数都来自同一组三个数字（不必每格都含满三个），同样能锁定同单元其余格的这三个候选。',
  },
  {
    id: 'tech-l7-ht',
    tag: 'L7 隐性三数组',
    text: '找隐性三数组时别只盯空格，换个角度按数字逐个扫描：哪三个数字在某宫只躲在相同的三格里。',
  },
  {
    id: 'tech-l8-xw',
    tag: 'L8 X-Wing',
    text: '某数字在两行中都只出现在相同的两列，四个交点构成矩形；这两列上的其余格都能安全排除该数字。',
  },
  {
    id: 'tech-l9-xyw',
    tag: 'L9 XY-Wing',
    text: '找到双值枢轴格 AB 与可见的两翼 AC、BC：无论枢轴取 A 还是 B，两翼必有一格为 C，共同可见格可消 C。',
  },
  {
    id: 'tech-l10-sf',
    tag: 'L10 Swordfish',
    text: 'X-Wing 扩展到三行三列就是剑鱼：某数字在三行的候选位置总计不超过三列时，这三列其余格都可消去它。',
  },
];

/**
 * Picks a static bookmark tip when entering pause state, avoiding consecutive repetition.
 */
export function pickNextPauseTip(
  lastTipId: string | null,
  randomFn: () => number = Math.random,
): PauseTip {
  const candidates =
    lastTipId !== null && PAUSE_TIPS.length > 1
      ? PAUSE_TIPS.filter((tip) => tip.id !== lastTipId)
      : PAUSE_TIPS;
  const clamped = Math.min(0.999999, Math.max(0, randomFn()));
  const index = Math.floor(clamped * candidates.length);
  return candidates[index]!;
}
