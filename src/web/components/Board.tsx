import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  COL_OF,
  DIGIT_BIT,
  DIGITS,
  POPCOUNT_512,
  ROW_OF,
  cellLabel,
  maskToDigits,
} from '../../core/constants.ts';
import type { Digit } from '../../core/types.ts';
import {
  areVariantPeers,
  isDiagonalCell,
} from '../../core/variants.ts';
import {
  getErrorCells,
  getVisibleNotes,
  resolveGameVariant,
  type GameState,
} from '../state/board-state.ts';
import { computePureLegalCandidates } from '../state/grid-utils.ts';
import { buildHintHighlights, type ChainOverlayInfo } from '../state/hint-highlights.ts';
import type { CellEffectKind } from '../utils/cell-feedback.ts';
import type { PauseTip } from '../utils/pause-tips.ts';
import styles from './Board.module.css';
import { PauseIcon } from './Icons.tsx';

export type { ChainOverlayInfo };

export interface BoardCellEffect {
  readonly seq: number;
  readonly cell: number;
  readonly kind: CellEffectKind;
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
  readonly cellEffect?: BoardCellEffect | null;
  readonly pauseTip?: PauseTip | null;
  readonly winOverlay?: ReactNode;
  readonly loading?: boolean;
  readonly onCellTap: (cell: number) => void;
  readonly onResume: () => void;
  readonly onRestartGame?: () => void;
  readonly onNewGame?: () => void;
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
  cellEffect = null,
  pauseTip = null,
  winOverlay = null,
  loading = false,
  onCellTap,
  onResume,
  onRestartGame,
  onNewGame,
}: BoardProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [pendingPauseAction, setPendingPauseAction] = useState<'restart' | 'new' | null>(null);
  const [pressedCell, setPressedCell] = useState<number | null>(null);
  const pressedCellTimerRef = useRef<number | null>(null);
  const lastPointerCellRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pressedCellTimerRef.current !== null) {
        window.clearTimeout(pressedCellTimerRef.current);
      }
    };
  }, []);

  const flashPressedCell = (cell: number) => {
    setPressedCell(cell);
    if (pressedCellTimerRef.current !== null) {
      window.clearTimeout(pressedCellTimerRef.current);
    }
    pressedCellTimerRef.current = window.setTimeout(() => {
      pressedCellTimerRef.current = null;
      setPressedCell((cur) => (cur === cell ? null : cur));
    }, 100);
  };

  useEffect(() => {
    if (!game.isPaused) {
      setPendingPauseAction(null);
    }
  }, [game.isPaused, game.puzzle]);

  const { filledCount, hasProgress } = useMemo(() => {
    let filled = 0;
    let hasNotes = false;
    for (let i = 0; i < 81; i++) {
      if (game.puzzle[i] === 0 && game.grid[i] !== 0) filled++;
      if (game.notes[i] !== 0) hasNotes = true;
    }
    return { filledCount: filled, hasProgress: filled > 0 || hasNotes };
  }, [game.grid, game.puzzle, game.notes]);
  const errorCells = useMemo(
    () => getErrorCells(game),
    [game.grid, game.puzzle, game.solution, game.errorMode],
  );
  const hintInfo = useMemo(
    () => buildHintHighlights(game.activeHint, chainOverlay),
    [game.activeHint, chainOverlay],
  );
  const variant = resolveGameVariant(game);
  const isDiagonal = variant === 'diagonal';
  const legalCandidates = useMemo(
    () => (highlightBivalue ? computePureLegalCandidates(game.grid, variant) : null),
    [highlightBivalue, game.grid, variant],
  );
  const visibleNotes = useMemo(
    () => getVisibleNotes(game.grid, game.notes, variant),
    [game.grid, game.notes, variant],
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

  const handleCellPointerDown = (cell: number, e: PointerEvent<HTMLButtonElement>) => {
    if (hasOverlay) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerCellRef.current = cell;
    flashPressedCell(cell);
    onCellTap(cell);
  };

  const handleCellPointerCancel = (cell: number) => {
    if (lastPointerCellRef.current === cell) {
      lastPointerCellRef.current = null;
    }
  };

  const handleCellClick = (cell: number, e: MouseEvent<HTMLButtonElement>) => {
    if (hasOverlay) return;
    if (lastPointerCellRef.current === cell && e.detail !== 0) {
      lastPointerCellRef.current = null;
      return;
    }
    lastPointerCellRef.current = null;
    flashPressedCell(cell);
    onCellTap(cell);
  };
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
        aria-label={isDiagonal ? '9×9 对角线数独棋盘' : '9×9 数独棋盘'}
        aria-hidden={hasOverlay}
      >
        {Array.from({ length: 9 }, (_, row) => (
          <div key={row} role="row" className={styles.row}>
            {Array.from({ length: 9 }, (_, col) => {
              const cell = row * 9 + col;
              const value = game.grid[cell]!;
              const isGiven = game.puzzle[cell] !== 0;
              const isSelected = game.selectedCell === cell;
              const isDiag = isDiagonal && isDiagonalCell(cell);
              const isPeer =
                game.selectedCell !== null &&
                !isSelected &&
                areVariantPeers(game.selectedCell, cell, variant);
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

              const noteMask = visibleNotes[cell]!;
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
              if (isDiag && !isPeer) classNames.push(styles.diagCell);
              if (isBivalue) classNames.push(styles.bivalue);
              if (isPeer) classNames.push(isDiag ? styles.diagPeer : styles.peer);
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

              const activeEffect =
                !game.isPaused && cellEffect && cellEffect.cell === cell ? cellEffect : null;
              const isPlacedAnim = activeEffect?.kind === 'placed';
              const isNotedAnim = activeEffect?.kind === 'noted';
              const isErrorAnim = activeEffect?.kind === 'error';
              if (isErrorAnim) classNames.push(styles.cellErrorShake);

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
                  data-pressed={pressedCell === cell ? 'true' : undefined}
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
                  onPointerDown={(e) => handleCellPointerDown(cell, e)}
                  onPointerCancel={() => handleCellPointerCancel(cell)}
                  onClick={(e) => handleCellClick(cell, e)}
                >
                  {showUnitPulse ? (
                    <span
                      key={pulseSeq}
                      className={styles.unitPulseSheen}
                      style={{ '--pulse-delay': `${unitPulseDelay}ms` } as CSSProperties}
                      aria-hidden="true"
                    />
                  ) : null}
                  {isNotedAnim ? (
                    <span
                      key={`noted-${activeEffect.seq}`}
                      className={styles.cellNotedSheen}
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
                    <span
                      key={
                        isPlacedAnim
                          ? `placed-${activeEffect.seq}`
                          : isErrorAnim
                            ? `error-${activeEffect.seq}`
                            : undefined
                      }
                      className={`${isGiven ? styles.givenDigit : styles.userDigit}${
                        isPlacedAnim ? ` ${styles.cellPlacedDigit}` : ''
                      }`}
                    >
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
            {onRestartGame || onNewGame ? (
              pendingPauseAction ? (
                <div className={styles.pauseConfirm} role="alertdialog" aria-label="确认对局操作">
                  <p className={styles.pauseConfirmText}>
                    {pendingPauseAction === 'restart'
                      ? filledCount > 0
                        ? `已填 ${filledCount} 格，确定清空并重玩本局？`
                        : '确定清空笔记并重玩本局？'
                      : filledCount > 0
                        ? `已填 ${filledCount} 格，确定放弃并开始新局？`
                        : '确定放弃当前进度并开始新局？'}
                  </p>
                  <div className={styles.pauseConfirmActions}>
                    <button
                      type="button"
                      className={styles.pauseConfirmCancel}
                      onClick={() => setPendingPauseAction(null)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className={styles.pauseConfirmOk}
                      disabled={loading}
                      onClick={() => {
                        const action = pendingPauseAction;
                        setPendingPauseAction(null);
                        if (action === 'restart') {
                          onRestartGame?.();
                        } else {
                          onNewGame?.();
                        }
                      }}
                    >
                      {pendingPauseAction === 'restart' ? '确认重玩' : '确认新局'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className={styles.pauseActions}>
                  {onRestartGame ? (
                    <button
                      type="button"
                      className={`${styles.pauseActionBtn} ${styles.pauseActionDanger}`}
                      disabled={!hasProgress || loading}
                      onClick={() => setPendingPauseAction('restart')}
                    >
                      重玩本局
                    </button>
                  ) : null}
                  {onNewGame ? (
                    <button
                      type="button"
                      className={styles.pauseActionBtn}
                      disabled={loading}
                      onClick={() => {
                        if (hasProgress) {
                          setPendingPauseAction('new');
                        } else {
                          onNewGame();
                        }
                      }}
                    >
                      开始新局
                    </button>
                  ) : null}
                </div>
              )
            ) : null}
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
