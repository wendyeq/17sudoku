import { cellLabel } from '../../core/index.ts';
import type { ActiveHint } from '../state/game-store.ts';
import {
  TECHNIQUE_LABELS,
  formatStepExplanationZh,
  formatStepTitle,
} from '../state/techniques.ts';
import styles from './HintBanner.module.css';
import { CloseIcon } from './Icons.tsx';

export interface HintBannerProps {
  readonly activeHint: ActiveHint;
  readonly onApply: () => void;
  readonly onJumpToPlacement: () => void;
  readonly onRevealFallback: () => void;
  readonly onDismiss: () => void;
}

export function HintBanner({
  activeHint,
  onApply,
  onJumpToPlacement,
  onRevealFallback,
  onDismiss,
}: HintBannerProps) {
  if (activeHint.mode === 'wrong-entries') {
    const cells = activeHint.wrongCells.map(cellLabel).join('、');
    return (
      <section className={`${styles.banner} ${styles.alert}`} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeAlert}>存在错填 · Wrong Entries</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>
          检测到已填格 {cells} 与唯一终盘不符，请先撤销或修正错填格，再继续使用逻辑提示。
        </p>
        <p className={styles.enText}>
          Incorrect entries at {activeHint.wrongCells.map(cellLabel).join(', ')}. Undo or fix them before continuing logical hints.
        </p>
      </section>
    );
  }

  const { mode, result } = activeHint;

  if (result.status === 'conflict') {
    const cells = result.conflictCells.map(cellLabel).join('、');
    return (
      <section className={`${styles.banner} ${styles.alert}`} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeAlert}>规则冲突 · Conflict</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>
          检测到同行/同列/同宫存在重复数字（标红格：{cells}），请先撤销或修改冲突格。
        </p>
        <p className={styles.enText}>{result.message}</p>
      </section>
    );
  }

  if (result.status === 'contradiction') {
    const cells = result.contradictionCells.map(cellLabel).join('、');
    return (
      <section className={`${styles.banner} ${styles.alert}`} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeAlert}>逻辑矛盾 · Contradiction</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>
          空格 {cells} 已无合法候选数（0 候选），说明盘面此前存在填错的数字，请撤销或检查已填格。
        </p>
        <p className={styles.enText}>
          Zero legal candidates remaining at {result.contradictionCells.map(cellLabel).join(', ')}.
        </p>
      </section>
    );
  }

  if (result.status === 'solved') {
    return (
      <section className={`${styles.banner} ${styles.success}`} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeSuccess}>已完成 · Solved</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>当前盘面已无空格，数独已完成。</p>
      </section>
    );
  }

  if (result.status === 'stuck') {
    const bottlenecks = result.bottleneckCells.slice(0, 4).map(cellLabel).join('、');
    return (
      <section className={`${styles.banner} ${styles.warn}`} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeWarn}>超出 L1–L10 · Beyond Swordfish</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>
          当前盘面已超出 L1–L10 人类技巧范围（瓶颈双值格：{bottlenecks || '—'}）。可尝试分支推理或直接揭示一格答案。
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.primaryBtn} onClick={onRevealFallback}>
            揭示一格答案
          </button>
          <button type="button" className={styles.ghostBtn} onClick={onDismiss}>
            关闭
          </button>
        </div>
      </section>
    );
  }

  if (mode === 'step' && result.status === 'step') {
    const { step } = result;
    const isPlacement = step.placements.length > 0;
    return (
      <section className={styles.banner} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badge}>{formatStepTitle(step)}</span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        <p className={styles.zhText}>{formatStepExplanationZh(step)}</p>
        <p className={styles.enText}>{step.explanation}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primaryBtn} onClick={onApply}>
            {isPlacement
              ? `应用落子 (${cellLabel(step.placements[0]!.cell)} = ${step.placements[0]!.digit})`
              : '应用消元'}
          </button>
          {!isPlacement ? (
            <button type="button" className={styles.secondaryBtn} onClick={onJumpToPlacement}>
              直达落子
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  if (mode === 'placement' && result.status === 'placement') {
    const elimNames = Array.from(
      new Set(result.eliminationSteps.map((s) => TECHNIQUE_LABELS[s.technique].zh)),
    );
    const { placement, placementStep } = result;
    return (
      <section className={styles.banner} role="status" aria-live="polite">
        <div className={styles.head}>
          <span className={styles.badgeSuccess}>
            直达落子 · {cellLabel(placement.cell)} = {placement.digit}
          </span>
          <button type="button" className={styles.closeBtn} onClick={onDismiss} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
        {result.eliminationSteps.length > 0 ? (
          <p className={styles.chainMeta}>
            先经 {result.eliminationSteps.length} 步逻辑消元（{elimNames.join(' → ')}），随后由{' '}
            {formatStepTitle(placementStep)} 确定落子：
          </p>
        ) : null}
        <p className={styles.zhText}>{formatStepExplanationZh(placementStep)}</p>
        <p className={styles.enText}>{placementStep.explanation}</p>
        <div className={styles.actions}>
          <button type="button" className={styles.primaryBtn} onClick={onApply}>
            应用落子 ({cellLabel(placement.cell)} = {placement.digit})
          </button>
          <button type="button" className={styles.ghostBtn} onClick={onDismiss}>
            取消
          </button>
        </div>
      </section>
    );
  }

  return null;
}
