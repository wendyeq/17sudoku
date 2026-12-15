import { DIGITS } from '../../core/constants.ts';
import type { Digit } from '../../core/types.ts';
import {
  getErrorCells,
  hasAnyVisibleNotes,
  type GameState,
  type InputMode,
} from '../state/board-state.ts';
import { CheckIcon } from './Icons.tsx';
import styles from './Keypad.module.css';

export interface KeypadProps {
  readonly game: GameState;
  readonly highlightBivalue?: boolean;
  readonly onPressDigit: (digit: Digit) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onErase: () => void;
  readonly onToggleNotes: () => void;
  readonly onToggleAllNotes: () => void;
  readonly onToggleBivalue?: () => void;
  readonly onStepHint: () => void;
  readonly onPlacementHint: () => void;
  readonly onChangeInputMode: (mode: InputMode) => void;
}

export function Keypad({
  game,
  highlightBivalue = false,
  onPressDigit,
  onUndo,
  onRedo,
  onErase,
  onToggleNotes,
  onToggleAllNotes,
  onToggleBivalue,
  onStepHint,
  onPlacementHint,
  onChangeInputMode,
}: KeypadProps) {
  const disabled = game.status !== 'playing' || game.isPaused;
  const hasNotes = hasAnyVisibleNotes(game.grid, game.notes);
  const placed = new Uint8Array(10);
  for (let i = 0; i < game.grid.length; i++) {
    const v = game.grid[i]!;
    if (v >= 1 && v <= 9) {
      placed[v]!++;
    }
  }
  const errorDigits = new Set<number>();
  for (const cell of getErrorCells(game)) {
    const v = game.grid[cell]!;
    if (v >= 1 && v <= 9) {
      errorDigits.add(v);
    }
  }

  return (
    <section className={styles.keypad} aria-label="输入控制区">
      <div className={styles.modeRow}>
        <div className={styles.modeSwitch} role="group" aria-label="输入模式">
          <button
            type="button"
            className={`${styles.modeBtn} ${game.inputMode === 'cell-first' ? styles.modeBtnActive : ''}`}
            onClick={() => onChangeInputMode('cell-first')}
            disabled={disabled}
            aria-pressed={game.inputMode === 'cell-first'}
          >
            先选格再填数
          </button>
          <button
            type="button"
            className={`${styles.modeBtn} ${game.inputMode === 'digit-first' ? styles.modeBtnActive : ''}`}
            onClick={() => onChangeInputMode('digit-first')}
            disabled={disabled}
            aria-pressed={game.inputMode === 'digit-first'}
          >
            先锁数再连点
            {game.inputMode === 'digit-first' && game.activeDigit !== null
              ? ` · ${game.activeDigit}`
              : ''}
          </button>
        </div>

        {onToggleBivalue ? (
          <button
            type="button"
            className={`${styles.notesToggle} ${highlightBivalue ? styles.notesToggleActive : ''}`}
            onClick={onToggleBivalue}
            disabled={disabled}
            aria-pressed={highlightBivalue}
            title="高亮全盘双值格 (B)"
          >
            双值格
          </button>
        ) : null}

        <button
          type="button"
          className={`${styles.notesToggle} ${game.notesMode ? styles.notesToggleActive : ''}`}
          onClick={onToggleNotes}
          disabled={disabled}
          aria-pressed={game.notesMode}
          title="笔记模式 (N)"
        >
          笔记 {game.notesMode ? '开' : '关'}
        </button>
      </div>

      <div className={styles.digitsRow} role="group" aria-label="数字键盘 1 到 9">
        {DIGITS.map((digit) => {
          const placedCount = placed[digit]!;
          const left = Math.max(0, 9 - placedCount);
          const isLocked = game.inputMode === 'digit-first' && game.activeDigit === digit;
          const isDone = placedCount === 9 && !errorDigits.has(digit);
          return (
            <button
              key={digit}
              type="button"
              className={`${styles.digitBtn} ${isLocked ? styles.digitLocked : ''} ${
                isDone && !isLocked ? styles.digitDone : ''
              }`}
              onClick={() => onPressDigit(digit)}
              disabled={disabled}
              aria-pressed={game.inputMode === 'digit-first' ? isLocked : undefined}
              aria-label={`数字 ${digit}，剩余 ${left} 个`}
            >
              <span className={styles.digitNum}>{digit}</span>
              <span className={styles.digitLeft} aria-hidden="true">
                {isDone ? <CheckIcon size={11} /> : left}
              </span>
            </button>
          );
        })}
      </div>

      <div className={styles.toolGrid} role="toolbar" aria-label="操作工具栏">
        <button
          type="button"
          className={styles.toolBtn}
          onClick={onUndo}
          disabled={disabled || game.undoStack.length === 0}
          title="撤销 (Ctrl/Cmd+Z)"
        >
          撤销
        </button>
        <button
          type="button"
          className={styles.toolBtn}
          onClick={onRedo}
          disabled={disabled || game.redoStack.length === 0}
          title="恢复 (Ctrl/Cmd+Shift+Z)"
        >
          恢复
        </button>
        <button
          type="button"
          className={styles.toolBtn}
          onClick={onErase}
          disabled={disabled || game.selectedCell === null}
          title="擦除当前格 (Backspace / Delete)"
        >
          擦除
        </button>
        <button
          type="button"
          className={`${styles.toolBtn} ${hasNotes ? styles.clearNotesBtn : ''}`}
          onClick={onToggleAllNotes}
          disabled={disabled}
          title={hasNotes ? '清空盘面全部候选数' : '为所有空格一键填满合法候选数'}
        >
          {hasNotes ? '清空候选' : '一键候选'}
        </button>
        <button
          type="button"
          className={`${styles.toolBtn} ${styles.hintBtn}`}
          onClick={onStepHint}
          disabled={disabled}
          title="单步逻辑提示 (H)"
        >
          提示一步
        </button>
        <button
          type="button"
          className={`${styles.toolBtn} ${styles.hintBtn}`}
          onClick={onPlacementHint}
          disabled={disabled}
          title="连续逻辑推理直达落子 (Shift+H)"
        >
          直达落子
        </button>
      </div>
    </section>
  );
}
