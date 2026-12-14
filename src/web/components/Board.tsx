import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import {
  COL_OF,
  DIGIT_BIT,
  DIGITS,
  POPCOUNT_512,
  ROW_OF,
  arePeers,
  cellLabel,
  computePureLegalCandidates,
  maskToDigits,
} from '../../core/index.ts';
import type { ContradictionChain, Digit } from '../../core/types.ts';
import { getErrorCells, type ActiveHint, type GameState } from '../state/game-store.ts';
import type { PauseTip } from '../utils/pause-tips.ts';
import styles from './Board.module.css';
import { PauseIcon } from './Icons.tsx';

export interface ChainOverlayInfo {
  readonly chain: ContradictionChain;
  readonly stepIndex: number;
}

export interface BoardProps {
  readonly game: GameState;
  readonly highlightBivalue?: boolean;
  readonly chainOverlay?: ChainOverlayInfo | null;
  readonly scratchGrid?: Uint8Array | null;
  readonly scratchOrder?: readonly number[];
  readonly extraErrorCells?: ReadonlySet<number>;
  readonly celebrateWin?: boolean;
  readonly winOriginCell?: number | null;
  readonly pulseCells?: ReadonlyMap<number, number>;
  readonly pulseSeq?: number;
  readonly pauseTip?: PauseTip | null;
  readonly winOverlay?: ReactNode;
  readonly onCellTap: (cell: number) => void;
  readonly onResume: () => void;
}

interface ChainStepCellMeta {
  readonly digit: Digit;
  readonly order: number;
}

interface HintHighlightInfo {
  readonly focusCells: ReadonlySet<number>;
  readonly placementMap: ReadonlyMap<number, Digit>;
  readonly elimMap: ReadonlyMap<number, ReadonlySet<Digit>>;
  readonly alertCells: ReadonlySet<number>;
  readonly chainAssumeMap: ReadonlyMap<number, Digit>;
  readonly chainStepMap: ReadonlyMap<number, ChainStepCellMeta>;
}

function applyChainOverlay(
  chain: ContradictionChain,
  stepIndex: number,
  placementMap: Map<number, Digit>,
  alertCells: Set<number>,
  chainAssumeMap: Map<number, Digit>,
  chainStepMap: Map<number, ChainStepCellMeta>,
): void {
  const showConclusion = stepIndex >= chain.steps.length + 1;
  const showContradiction = stepIndex >= chain.steps.length;

  if (showConclusion) {
    placementMap.set(chain.startCell, chain.provenDigit);
  } else {
    chainAssumeMap.set(chain.startCell, chain.assumedDigit);
  }

  const maxStepVisible = Math.min(stepIndex, chain.steps.length - 1);
  for (let i = 1; i <= maxStepVisible; i++) {
    const st = chain.steps[i]!;
    chainStepMap.set(st.cell, { digit: st.digit, order: i });
  }

  if (showContradiction) {
    for (const c of chain.contradiction.cells) {
      alertCells.add(c);
    }
  }
}

function buildHintHighlights(
  hint: ActiveHint | null,
  chainOverlay?: ChainOverlayInfo | null,
): HintHighlightInfo {
  const focusCells = new Set<number>();
  const placementMap = new Map<number, Digit>();
  const elimMap = new Map<number, Set<Digit>>();
  const alertCells = new Set<number>();
  const chainAssumeMap = new Map<number, Digit>();
  const chainStepMap = new Map<number, ChainStepCellMeta>();

  if (chainOverlay) {
    applyChainOverlay(
      chainOverlay.chain,
      chainOverlay.stepIndex,
      placementMap,
      alertCells,
      chainAssumeMap,
      chainStepMap,
    );
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (!hint) {
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'wrong-entries') {
    for (const c of hint.wrongCells) alertCells.add(c);
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'chain') {
    applyChainOverlay(
      hint.chain,
      hint.stepIndex,
      placementMap,
      alertCells,
      chainAssumeMap,
      chainStepMap,
    );
    return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
  }

  if (hint.mode === 'step') {
    const res = hint.result;
    if (res.status === 'step') {
      for (const c of res.step.focusCells) focusCells.add(c);
      for (const p of res.step.placements) placementMap.set(p.cell, p.digit);
      for (const e of res.step.eliminations) {
        const set = elimMap.get(e.cell) ?? new Set<Digit>();
        for (const d of e.digits) set.add(d);
        elimMap.set(e.cell, set);
      }
    } else if (res.status === 'conflict') {
      for (const c of res.conflictCells) alertCells.add(c);
    } else if (res.status === 'contradiction') {
      for (const c of res.contradictionCells) alertCells.add(c);
    } else if (res.status === 'stuck') {
      for (const c of res.bottleneckCells) focusCells.add(c);
    }
  } else {
    const res = hint.result;
    if (res.status === 'placement') {
      for (const c of res.placementStep.focusCells) focusCells.add(c);
      placementMap.set(res.placement.cell, res.placement.digit);
      for (const step of res.eliminationSteps) {
        for (const e of step.eliminations) {
          const set = elimMap.get(e.cell) ?? new Set<Digit>();
          for (const d of e.digits) set.add(d);
          elimMap.set(e.cell, set);
        }
      }
    } else if (res.status === 'conflict') {
      for (const c of res.conflictCells) alertCells.add(c);
    } else if (res.status === 'contradiction') {
      for (const c of res.contradictionCells) alertCells.add(c);
    } else if (res.status === 'stuck') {
      for (const c of res.bottleneckCells) focusCells.add(c);
    }
  }

  return { focusCells, placementMap, elimMap, alertCells, chainAssumeMap, chainStepMap };
}

export function Board({
  game,
  highlightBivalue = false,
  chainOverlay = null,
  scratchGrid = null,
  scratchOrder,
  extraErrorCells,
  celebrateWin = false,
  winOriginCell = null,
  pulseCells,
  pulseSeq = 0,
  pauseTip = null,
  winOverlay = null,
  onCellTap,
  onResume,
}: BoardProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const errorCells = useMemo(
    () => getErrorCells(game),
    [game.grid, game.puzzle, game.solution, game.errorMode],
  );
  const hintInfo = useMemo(
    () => buildHintHighlights(game.activeHint, chainOverlay),
    [game.activeHint, chainOverlay],
  );
  const legalCandidates = useMemo(
    () => (highlightBivalue ? computePureLegalCandidates(game.grid) : null),
    [highlightBivalue, game.grid],
  );
  const scratchStepMap = useMemo(() => {
    const map = new Map<number, number>();
    if (scratchOrder) {
      scratchOrder.forEach((cell, idx) => map.set(cell, idx + 1));
    }
    return map;
  }, [scratchOrder]);

  // Keep roving-tabIndex DOM focus aligned with arrow-key cell navigation when focus is inside the grid
  useEffect(() => {
    if (game.isPaused || game.selectedCell === null) return;
    const gridEl = gridRef.current;
    if (!gridEl || !gridEl.contains(document.activeElement)) return;
    const target = gridEl.querySelector<HTMLButtonElement>(
      `button[data-cell="${game.selectedCell}"]`,
    );
    if (target && target !== document.activeElement) {
      target.focus();
    }
  }, [game.selectedCell, game.isPaused]);

  const isWon = game.status === 'won';
  const hasOverlay = game.isPaused || Boolean(winOverlay);
  const originRow =
    winOriginCell !== null && winOriginCell >= 0 && winOriginCell < 81 ? ROW_OF[winOriginCell]! : 4;
  const originCol =
    winOriginCell !== null && winOriginCell >= 0 && winOriginCell < 81 ? COL_OF[winOriginCell]! : 4;
  const highlightedDigit: number =
    !isWon && game.inputMode === 'digit-first' && game.activeDigit !== null
      ? game.activeDigit
      : game.selectedCell !== null && game.grid[game.selectedCell] !== 0
        ? game.grid[game.selectedCell]!
        : 0;

  return (
    <div className={`${styles.boardShell} ${isWon ? styles.boardWon : ''}`}>
      <div
        ref={gridRef}
        className={styles.grid}
        role="grid"
        aria-label="9×9 数独棋盘"
        aria-hidden={hasOverlay}
      >
        {Array.from({ length: 9 }, (_, row) => (
          <div key={row} role="row" className={styles.row}>
            {Array.from({ length: 9 }, (_, col) => {
              const cell = row * 9 + col;
              const value = game.grid[cell]!;
              const isGiven = game.puzzle[cell] !== 0;
              const isSelected = game.selectedCell === cell;
              const isPeer =
                game.selectedCell !== null &&
                !isSelected &&
                arePeers(game.selectedCell, cell);
              const isSameDigit =
                highlightedDigit !== 0 && value === highlightedDigit && !isSelected;

              const isError = errorCells.has(cell) || (extraErrorCells?.has(cell) ?? false);
              const isAlert = hintInfo.alertCells.has(cell);
              const previewDigit = hintInfo.placementMap.get(cell);
              const elimDigits = hintInfo.elimMap.get(cell);
              const isHintFocus = hintInfo.focusCells.has(cell);
              const chainAssumeDigit = hintInfo.chainAssumeMap.get(cell);
              const chainStepMeta = hintInfo.chainStepMap.get(cell);
              const scratchDigit =
                value === 0 && scratchGrid && scratchGrid[cell] !== 0
                  ? (scratchGrid[cell]! as Digit)
                  : undefined;
              const scratchStepNum = scratchDigit !== undefined ? scratchStepMap.get(cell) : undefined;

              const noteMask = game.notes[cell]!;
              const effectiveCandMask =
                noteMask !== 0 ? noteMask : legalCandidates ? legalCandidates[cell]! : 0;
              const isBivalue =
                highlightBivalue &&
                !isWon &&
                value === 0 &&
                POPCOUNT_512[effectiveCandMask] === 2;

              const classNames = [styles.cell];
              if (col === 2 || col === 5) classNames.push(styles.boxRight);
              if (row === 2 || row === 5) classNames.push(styles.boxBottom);
              if (isBivalue) classNames.push(styles.bivalue);
              if (isPeer) classNames.push(styles.peer);
              if (scratchDigit !== undefined) classNames.push(styles.scratchCell);
              if (isSameDigit) classNames.push(styles.sameDigit);
              if (isSelected) classNames.push(styles.selected);
              if (isHintFocus) classNames.push(styles.hintFocus);
              if (elimDigits) classNames.push(styles.hintElimCell);
              if (chainStepMeta) classNames.push(styles.chainStep);
              if (chainAssumeDigit !== undefined) classNames.push(styles.chainAssume);
              if (previewDigit !== undefined) classNames.push(styles.hintPlace);
              if (isError || isAlert) classNames.push(styles.error);
              const showWinPulse = celebrateWin && isWon && game.selectedCell === null;
              if (showWinPulse) classNames.push(styles.winPulse);
              const unitPulseDelay = !isWon && !game.isPaused ? pulseCells?.get(cell) : undefined;
              const showUnitPulse = unitPulseDelay !== undefined;
              if (showUnitPulse) classNames.push(styles.unitPulse);

              const cellStyle = showWinPulse
                ? ({
                    '--win-delay': `${Math.round(Math.hypot(row - originRow, col - originCol) * 42)}ms`,
                  } as CSSProperties)
                : undefined;

              const labelParts = [cellLabel(cell)];
              if (value !== 0) {
                labelParts.push(isGiven ? `题面 ${value}` : `已填 ${value}`);
              } else {
                labelParts.push('空格');
                if (noteMask !== 0) {
                  labelParts.push(`笔记 ${maskToDigits(noteMask).join(' ')}`);
                }
              }
              if (isError || isAlert) labelParts.push('存在错误或冲突');

              return (
                <button
                  key={cell}
                  type="button"
                  role="gridcell"
                  data-cell={cell}
                  aria-label={labelParts.join('，')}
                  aria-selected={isSelected}
                  disabled={hasOverlay}
                  tabIndex={
                    hasOverlay
                      ? -1
                      : isSelected || (game.selectedCell === null && cell === 0)
                        ? 0
                        : -1
                  }
                  className={classNames.join(' ')}
                  style={cellStyle}
                  onClick={() => onCellTap(cell)}
                >
                  {showUnitPulse ? (
                    <span
                      key={pulseSeq}
                      className={styles.unitPulseSheen}
                      style={{ '--pulse-delay': `${unitPulseDelay}ms` } as CSSProperties}
                      aria-hidden="true"
                    />
                  ) : null}
                  {game.isPaused ? null : chainAssumeDigit !== undefined ? (
                    <>
                      <span className={`${styles.stepBadge} ${styles.chainAssumeBadge}`} aria-hidden="true">
                        设
                      </span>
                      <span className={styles.chainAssumeDigit}>{chainAssumeDigit}</span>
                    </>
                  ) : chainStepMeta !== undefined ? (
                    <>
                      <span className={`${styles.stepBadge} ${styles.chainStepBadge}`} aria-hidden="true">
                        {chainStepMeta.order}
                      </span>
                      <span className={styles.chainStepDigit}>{chainStepMeta.digit}</span>
                    </>
                  ) : value !== 0 ? (
                    <span className={isGiven ? styles.givenDigit : styles.userDigit}>
                      {value}
                    </span>
                  ) : previewDigit !== undefined ? (
                    <span className={styles.previewDigit}>{previewDigit}</span>
                  ) : scratchDigit !== undefined ? (
                    <>
                      {scratchStepNum !== undefined ? (
                        <span className={`${styles.stepBadge} ${styles.scratchBadge}`} aria-hidden="true">
                          {scratchStepNum}
                        </span>
                      ) : null}
                      <span className={styles.scratchDigit}>{scratchDigit}</span>
                    </>
                  ) : noteMask !== 0 || elimDigits ? (
                    <>
                      {isBivalue ? <span className={styles.bivalueDot} aria-hidden="true" /> : null}
                      <span className={styles.notesGrid} aria-hidden="true">
                        {DIGITS.map((d) => {
                          const hasNote = (noteMask & DIGIT_BIT[d]!) !== 0;
                          const isElim = elimDigits?.has(d) ?? false;
                          if (!hasNote && !isElim) {
                            return <span key={d} className={styles.noteSlot} />;
                          }
                          const noteClass = isElim
                            ? styles.noteElim
                            : highlightedDigit === d
                              ? styles.noteHighlight
                              : styles.noteDigit;
                          return (
                            <span key={d} className={`${styles.noteSlot} ${noteClass}`}>
                              {d}
                            </span>
                          );
                        })}
                      </span>
                    </>
                  ) : isBivalue ? (
                    <span className={styles.bivalueDot} aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {game.isPaused ? (
        <div className={styles.pauseOverlay} role="region" aria-label="游戏已暂停">
          <div className={styles.pauseCard}>
            <div className={styles.pauseIcon} aria-hidden="true">
              <PauseIcon size={18} />
            </div>
            <p className={styles.pauseTitle}>游戏已暂停</p>
            <p className={styles.pauseSub}>计时已停止，棋盘内容已隐藏</p>
            <button type="button" className={styles.resumeBtn} onClick={onResume}>
              继续游戏
            </button>
            {pauseTip ? (
              <aside className={styles.pauseTip} aria-label="数独小书签">
                <span className={styles.pauseTipTag}>{pauseTip.tag}</span>
                <p className={styles.pauseTipText}>{pauseTip.text}</p>
              </aside>
            ) : null}
          </div>
        </div>
      ) : (
        winOverlay
      )}
    </div>
  );
}
