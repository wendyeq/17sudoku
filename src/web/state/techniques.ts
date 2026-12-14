import { TECHNIQUE_INFO, cellLabel } from '../../core/index.ts';
import type {
  ChainContradiction,
  ChainInferenceStep,
  ContradictionChain,
  DifficultyTier,
  EliminationAction,
  SolveStep,
  TechniqueCode,
  UnitType,
} from '../../core/types.ts';

export interface TechniqueLocale {
  readonly zh: string;
  readonly en: string;
  readonly level: number;
  readonly briefZh: string;
}

export const TECHNIQUE_LABELS: Readonly<Record<TechniqueCode, TechniqueLocale>> = {
  NS: {
    zh: '唯一余数',
    en: 'Naked Single',
    level: 1,
    briefZh: '该格仅剩唯一合法候选数',
  },
  HS_BOX: {
    zh: '宫内摒除',
    en: 'Hidden Single (Box)',
    level: 2,
    briefZh: '该数字在本宫内仅有一格可填',
  },
  HS_LINE: {
    zh: '行列摒除',
    en: 'Hidden Single (Line)',
    level: 2,
    briefZh: '该数字在同行或同列中仅有一格可填',
  },
  LOCKED: {
    zh: '区块排除',
    en: 'Locked Candidates',
    level: 3,
    briefZh: '候选数锁定在宫与行列交集内，可排除其余位置',
  },
  NP: {
    zh: '显性数对',
    en: 'Naked Pair',
    level: 4,
    briefZh: '同单元两格仅含相同两候选数，其余格可消去这两个数',
  },
  HP: {
    zh: '隐性数对',
    en: 'Hidden Pair',
    level: 5,
    briefZh: '两个数字在同单元内只出现在两格中，这两格可消去其余候选',
  },
  NT: {
    zh: '显性三数组',
    en: 'Naked Triple',
    level: 6,
    briefZh: '同单元三格共享至多三个候选数，其余格可消去这些数',
  },
  HT: {
    zh: '隐性三数组',
    en: 'Hidden Triple',
    level: 7,
    briefZh: '三个数字在同单元仅落于三格中，这三格可消去其余候选',
  },
  XW: {
    zh: 'X-Wing 矩形排除',
    en: 'X-Wing',
    level: 8,
    briefZh: '某数字在两行（或两列）中对齐于相同两列（或两行），可排除交叉线上其余候选',
  },
  XYW: {
    zh: 'XY-Wing 翼排除',
    en: 'XY-Wing',
    level: 9,
    briefZh: '枢轴格与两翼构成双值链，同时可见两翼的格可消去公共候选数',
  },
  SF: {
    zh: 'Swordfish 剑鱼排除',
    en: 'Swordfish',
    level: 10,
    briefZh: '某数字在三行与三列形成鱼形结构，可排除其余交叉位候选',
  },
  GUESS: {
    zh: '超纲推理',
    en: 'Beyond L10',
    level: 99,
    briefZh: '超出 L1–L10 逻辑规则范围，需要高阶链或试错',
  },
};

export const TIER_LABELS: Readonly<
  Record<DifficultyTier, { readonly zh: string; readonly shortZh: string; readonly en: string }>
> = {
  easy: { zh: '入门', shortZh: '入门', en: 'Easy' },
  medium: { zh: '进阶', shortZh: '进阶', en: 'Medium' },
  hard: { zh: '困难', shortZh: '困难', en: 'Hard' },
  clue17: { zh: '17提示', shortZh: '17提示', en: '17-Clue' },
};

function formatUnitZh(type?: UnitType, index?: number): string {
  if (!type || index === undefined) return '';
  const n = index + 1;
  if (type === 'row') return `第 ${n} 行`;
  if (type === 'col') return `第 ${n} 列`;
  return `第 ${n} 宫`;
}

function formatElimsZh(elims: readonly EliminationAction[]): string {
  return elims
    .map((e) => `${cellLabel(e.cell)} 消去 ${e.digits.join('/')}`)
    .join('，');
}

export function formatStepExplanationZh(step: SolveStep): string {
  const label = TECHNIQUE_LABELS[step.technique];
  const unit = formatUnitZh(step.unitType, step.unitIndex);
  const focus = step.focusCells.map(cellLabel).join('、');

  if (step.placements.length > 0) {
    const p = step.placements[0]!;
    if (step.technique === 'NS') {
      return `${label.zh}：${cellLabel(p.cell)} 仅剩唯一候选数 ${p.digit}，可直接填入。`;
    }
    return `${label.zh}：在${unit || '对应单元'}中，数字 ${p.digit} 只能填入 ${cellLabel(p.cell)}。`;
  }

  const elimText = formatElimsZh(step.eliminations);
  const digitsText = step.digits.join('/');
  if (unit) {
    return `${label.zh}（${unit}，关键格 ${focus}，数字 ${digitsText}）：${elimText}。`;
  }
  return `${label.zh}（关键格 ${focus}，数字 ${digitsText}）：${elimText}。`;
}

export function formatStepTitle(step: SolveStep): string {
  const meta = TECHNIQUE_INFO[step.technique];
  const loc = TECHNIQUE_LABELS[step.technique];
  return `L${meta.level} · ${loc.zh} (${loc.en})`;
}

export function formatChainStepZh(step: ChainInferenceStep, index: number): string {
  const pos = cellLabel(step.cell);
  if (step.reason === 'assume' || index === 0) {
    return `假设 ${pos} = ${step.digit}`;
  }
  if (step.reason === 'naked-single') {
    return `推演 ${index}：${pos} 仅剩唯一候选 ${step.digit}`;
  }
  const unit = formatUnitZh(step.unitType, step.unitIndex);
  return `推演 ${index}：${unit}中只有 ${pos} 能放 ${step.digit}`;
}

export function formatChainContradictionZh(contra: ChainContradiction): string {
  if (contra.kind === 'empty-cell' && contra.cell !== undefined) {
    return `矛盾：${cellLabel(contra.cell)} 候选数被排空（0 候选）`;
  }
  const unit = formatUnitZh(contra.unitType, contra.unitIndex);
  if (unit && contra.digit !== undefined) {
    return `矛盾：${unit}已无处放置数字 ${contra.digit}`;
  }
  return '矛盾：盘面出现逻辑冲突';
}

export function formatChainConclusionZh(chain: ContradictionChain): string {
  return `证伪假设 ${cellLabel(chain.startCell)} = ${chain.assumedDigit}，故 ${cellLabel(chain.startCell)} 必填 ${chain.provenDigit}。`;
}

export function formatChainStepNarrativeZh(chain: ContradictionChain, stepIndex: number): string {
  if (stepIndex <= 0) {
    const [a, b] = chain.startCandidates;
    return `起点双值格 ${cellLabel(chain.startCell)} 仅剩 {${a}, ${b}}：先假设 ${cellLabel(chain.startCell)} = ${chain.assumedDigit} 成立。`;
  }
  if (stepIndex < chain.steps.length) {
    return formatChainStepZh(chain.steps[stepIndex]!, stepIndex);
  }
  if (stepIndex === chain.steps.length) {
    return formatChainContradictionZh(chain.contradiction);
  }
  return `${formatChainContradictionZh(chain.contradiction)} → ${formatChainConclusionZh(chain)}`;
}
