import { useMemo } from 'react';
import {
  DIGIT_BIT,
  DIGITS,
  arePeers,
  cellLabel,
} from '../../core/index.ts';
import type { Digit } from '../../core/types.ts';
import { getErrorCells, type GameState } from '../state/game-store.ts';
import styles from './Board.module.css';

export interface BoardProps {
  readonly game: GameState;
  readonly onCellTap: (cell: number) => void;
  readonly onResume: () => void;
}

interface HintHighlightInfo {
  readonly focusCells: ReadonlySet<number>;
  readonly placementMap: ReadonlyMap<number, Digit>;
  readonly elimMap: ReadonlyMap<number, ReadonlySet<Digit>>;
  readonly alertCells: ReadonlySet<number>;
}

function buildHintHighlights(game: GameState): HintHighlightInfo {
  const focusCells = new Set<number>();
  const placementMap = new Map<number, Digit>();
  const elimMap = new Map<number, Set<Digit>>();
  const alertCells = new Set<number>();

  const hint = game.activeHint;
  if (!hint) {
    return { focusCells, placementMap, elimMap, alertCells };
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

  return { focusCells, placementMap, elimMap, alertCells };
}

export function Board({ game, onCellTap, onResume }: BoardProps) {
  const errorCells = useMemo(() => getErrorCells(game), [game]);
  const hintInfo = useMemo(() => buildHintHighlights(game), [game]);

  const highlightedDigit: number =
    game.inputMode === 'digit-first' && game.activeDigit !== null
      ? game.activeDigit
      : game.selectedCell !== null && game.grid[game.selectedCell] !== 0
        ? game.grid[game.selectedCell]!
        : 0;

  return (
    <div className={styles.boardShell}>
      <div
        className={styles.grid}
        role="grid"
        aria-label="9×9 数独棋盘"
        aria-hidden={game.isPaused}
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

              const isError = errorCells.has(cell);
              const isAlert = hintInfo.alertCells.has(cell);
              const previewDigit = hintInfo.placementMap.get(cell);
              const elimDigits = hintInfo.elimMap.get(cell);
              const isHintFocus = hintInfo.focusCells.has(cell);

              const noteMask = game.notes[cell]!;

              const classNames = [styles.cell];
              if (col === 2 || col === 5) classNames.push(styles.boxRight);
              if (row === 2 || row === 5) classNames.push(styles.boxBottom);
              if (isPeer) classNames.push(styles.peer);
              if (isSameDigit) classNames.push(styles.sameDigit);
              if (isSelected) classNames.push(styles.selected);
              if (isHintFocus) classNames.push(styles.hintFocus);
              if (elimDigits) classNames.push(styles.hintElimCell);
              if (previewDigit !== undefined) classNames.push(styles.hintPlace);
              if (isError || isAlert) classNames.push(styles.error);

              const labelParts = [cellLabel(cell)];
              if (value !== 0) {
                labelParts.push(isGiven ? `题面 ${value}` : `已填 ${value}`);
              } else {
                labelParts.push('空格');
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
                  disabled={game.isPaused}
                  tabIndex={game.isPaused ? -1 : isSelected ? 0 : -1}
                  className={classNames.join(' ')}
                  onClick={() => onCellTap(cell)}
                >
                  {game.isPaused ? null : value !== 0 ? (
                    <span className={isGiven ? styles.givenDigit : styles.userDigit}>
                      {value}
                    </span>
                  ) : previewDigit !== undefined ? (
                    <span className={styles.previewDigit}>{previewDigit}</span>
                  ) : noteMask !== 0 || elimDigits ? (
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
              ❚❚
            </div>
            <p className={styles.pauseTitle}>游戏已暂停</p>
            <p className={styles.pauseSub}>计时已停止，棋盘内容已隐藏</p>
            <button type="button" className={styles.resumeBtn} onClick={onResume}>
              继续游戏
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
