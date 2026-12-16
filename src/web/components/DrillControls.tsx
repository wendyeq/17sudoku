import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { DIGITS, cellLabel } from '../../core/index.ts';
import type { Digit } from '../../core/types.ts';
import { formatDrillGuideText, type DrillState } from '../state/drill-store.ts';
import { hasAnyVisibleNotes, type InputMode } from '../state/board-state.ts';
import { ChainStepper } from './HintBanner.tsx';
import styles from './DrillControls.module.css';

export interface DrillControlsProps {
  readonly drill: DrillState;
  readonly onPressDigit: (digit: Digit) => void;
  readonly onErase: () => void;
  readonly onToggleBivalue: () => void;
  readonly onToggleScratch: () => void;
  readonly onUndoScratch: () => void;
  readonly onClearScratch: () => void;
  readonly onToggleNotes: () => void;
  readonly onToggleAllNotes: () => void;
  readonly onChangeInputMode: (mode: InputMode) => void;
  readonly onRequestHint: () => void;
  readonly onApplyHint: () => void;
  readonly onDismissHint: () => void;
  readonly onStepChain: (delta: number) => void;
  readonly onSelectChainStep: (stepIndex: number) => void;
  readonly onNextDrill: () => void;
}

export function DrillControls({
  drill,
  onPressDigit,
  onErase,
  onToggleBivalue,
  onToggleScratch,
  onUndoScratch,
  onClearScratch,
  onToggleNotes,
  onToggleAllNotes,
  onChangeInputMode,
  onRequestHint,
  onApplyHint,
  onDismissHint,
  onStepChain,
  onSelectChainStep,
  onNextDrill,
}: DrillControlsProps) {
  const isSolved = drill.status === 'solved';
  const hasNotes = hasAnyVisibleNotes(drill.grid, drill.notes);
  const hasScratch = drill.scratchOrder.length > 0;
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const pressedTimerRef = useRef<number | null>(null);
  const lastPointerDigitRef = useRef<Digit | null>(null);

  useEffect(() => {
    return () => {
      if (pressedTimerRef.current !== null) {
        window.clearTimeout(pressedTimerRef.current);
      }
    };
  }, []);

  const flashPressed = (key: string) => {
    setPressedKey(key);
    if (pressedTimerRef.current !== null) {
      window.clearTimeout(pressedTimerRef.current);
    }
    pressedTimerRef.current = window.setTimeout(() => {
      pressedTimerRef.current = null;
      setPressedKey((cur) => (cur === key ? null : cur));
    }, 110);
  };

  const handleAuxPointerDown = (key: string, e: PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    flashPressed(key);
  };

  const handleDigitPointerDown = (digit: Digit, e: PointerEvent<HTMLButtonElement>) => {
    if (isSolved) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerDigitRef.current = digit;
    flashPressed(`digit:${digit}`);
    onPressDigit(digit);
  };

  const handleDigitPointerCancel = (digit: Digit) => {
    if (lastPointerDigitRef.current === digit) {
      lastPointerDigitRef.current = null;
    }
  };

  const handleDigitClick = (digit: Digit, e: MouseEvent<HTMLButtonElement>) => {
    if (isSolved) return;
    if (lastPointerDigitRef.current === digit && e.detail !== 0) {
      lastPointerDigitRef.current = null;
      return;
    }
    lastPointerDigitRef.current = null;
    flashPressed(`digit:${digit}`);
    onPressDigit(digit);
  };

  const placed = new Uint8Array(10);
  for (let i = 0; i < drill.grid.length; i++) {
    const v = drill.grid[i]!;
    if (v >= 1 && v <= 9) placed[v]!++;
  }

  return (
    <section className={styles.panel} aria-label="反证道场控制区">
      {isSolved && drill.activeChain ? (
        <section className={`${styles.banner} ${styles.bannerSolved}`} role="status" aria-live="polite">
          <div className={styles.bannerHead}>
            <div className={styles.badgeGroup}>
              <span className={styles.badgeSuccess}>
                证伪成功 · {drill.solvedCell !== null ? cellLabel(drill.solvedCell) : ''} = {drill.solvedDigit}
              </span>
              {drill.attempts === 0 && !drill.usedHint ? (
                <span className={styles.badgeClean}>一次命中</span>
              ) : null}
            </div>
          </div>
          <ChainStepper
            chain={drill.activeChain}
            stepIndex={drill.chainStepIndex}
            onSelectStep={onSelectChainStep}
          />
          <div className={styles.actions}>
            <button type="button" className={styles.primaryBtn} onClick={onNextDrill}>
              下一道残局 (Enter)
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onSelectChainStep(0)}
              disabled={drill.chainStepIndex === 0}
            >
              从头复盘
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onStepChain(-1)}
              disabled={drill.chainStepIndex <= 0}
            >
              上一步
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onStepChain(1)}
              disabled={drill.chainStepIndex >= drill.activeChain.steps.length + 1}
            >
              下一步
            </button>
          </div>
        </section>
      ) : null}

      {!isSolved && drill.activeChain ? (
        <section className={styles.banner} role="status" aria-live="polite">
          <div className={styles.bannerHead}>
            <span className={styles.badgeHint}>
              反证提示 · {drill.activeChain.depth} 步证伪
            </span>
          </div>
          <ChainStepper
            chain={drill.activeChain}
            stepIndex={drill.chainStepIndex}
            onSelectStep={onSelectChainStep}
          />
          <div className={styles.actions}>
            <button type="button" className={styles.primaryBtn} onClick={onApplyHint}>
              应用落子 ({cellLabel(drill.activeChain.startCell)} = {drill.activeChain.provenDigit})
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onSelectChainStep(0)}
              disabled={drill.chainStepIndex === 0}
            >
              从头步进
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onStepChain(-1)}
              disabled={drill.chainStepIndex <= 0}
            >
              上一步
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => onStepChain(1)}
              disabled={drill.chainStepIndex >= drill.activeChain.steps.length + 1}
            >
              下一步
            </button>
            <button type="button" className={styles.ghostBtn} onClick={onDismissHint}>
              收起
            </button>
          </div>
        </section>
      ) : null}

      {!isSolved && drill.wrongMessage ? (
        <section className={`${styles.banner} ${styles.bannerWrong}`} role="status" aria-live="polite">
          <div className={styles.bannerHead}>
            <span className={styles.badgeWrong}>假设未成立</span>
          </div>
          <p className={styles.wrongText}>{drill.wrongMessage}</p>
        </section>
      ) : null}

      {!isSolved && drill.guideMessage ? (
        <section className={`${styles.banner} ${styles.bannerGuide}`} role="status" aria-live="polite">
          <div className={styles.bannerHead}>
            <span className={styles.badgeHint}>请换双值格起点（不计失误）</span>
          </div>
          <p className={styles.wrongText}>{drill.guideMessage}</p>
        </section>
      ) : null}

      {!isSolved ? (
        <>
          <div className={styles.guideBar}>
            <p className={styles.guideText}>{formatDrillGuideText(drill)}</p>
          </div>

          <div className={styles.scratchToggleRow} role="toolbar" aria-label="道场辅助开关">
            <button
              type="button"
              data-pressed={pressedKey === 'mode' ? 'true' : undefined}
              className={`${styles.pillToggle} ${drill.inputMode === 'digit-first' ? styles.pillToggleActive : ''}`}
              onPointerDown={(e) => handleAuxPointerDown('mode', e)}
              onClick={() =>
                onChangeInputMode(drill.inputMode === 'cell-first' ? 'digit-first' : 'cell-first')
              }
              title="切换输入模式 (M)"
            >
              {drill.inputMode === 'cell-first' ? '先选格' : '先锁数'}
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'bivalue' ? 'true' : undefined}
              className={`${styles.pillToggle} ${drill.highlightBivalue ? styles.pillToggleActive : ''}`}
              onPointerDown={(e) => handleAuxPointerDown('bivalue', e)}
              onClick={onToggleBivalue}
              aria-pressed={drill.highlightBivalue}
              title="高亮全盘双值格 (B)"
            >
              双值格 {drill.highlightBivalue ? '开' : '关'}
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'scratch' ? 'true' : undefined}
              className={`${styles.pillToggle} ${drill.scratchMode ? styles.pillToggleScratch : ''}`}
              onPointerDown={(e) => handleAuxPointerDown('scratch', e)}
              onClick={onToggleScratch}
              aria-pressed={drill.scratchMode}
              title="开启蓝色临时草稿推演，不计失误 (G)"
            >
              草稿推演 {drill.scratchMode ? '开' : '关'}
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'notes' ? 'true' : undefined}
              className={`${styles.pillToggle} ${drill.notesMode ? styles.pillToggleActive : ''}`}
              onPointerDown={(e) => handleAuxPointerDown('notes', e)}
              onClick={onToggleNotes}
              aria-pressed={drill.notesMode}
              title="笔记模式 (N)"
            >
              笔记 {drill.notesMode ? '开' : '关'}
            </button>
          </div>

          <div className={styles.digitsRow} role="group" aria-label="数字键盘 1 到 9">
            {DIGITS.map((digit) => {
              const left = Math.max(0, 9 - placed[digit]!);
              const isLocked = drill.inputMode === 'digit-first' && drill.activeDigit === digit;
              return (
                <button
                  key={digit}
                  type="button"
                  data-pressed={pressedKey === `digit:${digit}` ? 'true' : undefined}
                  className={`${styles.digitBtn} ${
                    drill.scratchMode && !isLocked ? styles.digitBtnScratch : ''
                  } ${isLocked ? styles.digitLocked : ''}`}
                  onPointerDown={(e) => handleDigitPointerDown(digit, e)}
                  onPointerCancel={() => handleDigitPointerCancel(digit)}
                  onClick={(e) => handleDigitClick(digit, e)}
                  aria-label={`数字 ${digit}，剩余 ${left} 个`}
                >
                  <span className={styles.digitNum}>{digit}</span>
                  <span className={styles.digitLeft} aria-hidden="true">
                    {left}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={styles.toolGrid} role="toolbar" aria-label="道场操作栏">
            <button
              type="button"
              data-pressed={pressedKey === 'erase' ? 'true' : undefined}
              className={styles.toolBtn}
              onPointerDown={(e) => handleAuxPointerDown('erase', e)}
              onClick={hasScratch ? onUndoScratch : onErase}
              disabled={!hasScratch && drill.selectedCell === null}
              title={hasScratch ? '撤销一步草稿' : '擦除当前格'}
            >
              {hasScratch ? '退草稿' : '擦除'}
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'clear-scratch' ? 'true' : undefined}
              className={styles.toolBtn}
              onPointerDown={(e) => handleAuxPointerDown('clear-scratch', e)}
              onClick={onClearScratch}
              disabled={!hasScratch}
              title="清空全部蓝色草稿 (Esc)"
            >
              清草稿
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'all-notes' ? 'true' : undefined}
              className={styles.toolBtn}
              onPointerDown={(e) => handleAuxPointerDown('all-notes', e)}
              onClick={onToggleAllNotes}
              title={hasNotes ? '清空盘面候选数' : '一键填满合法候选数'}
            >
              {hasNotes ? '清候选' : '全候选'}
            </button>
            <button
              type="button"
              data-pressed={pressedKey === 'hint' ? 'true' : undefined}
              className={`${styles.toolBtn} ${styles.hintBtn}`}
              onPointerDown={(e) => handleAuxPointerDown('hint', e)}
              onClick={onRequestHint}
              title="查看最短双值格反证链 (H)"
            >
              反证提示
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
