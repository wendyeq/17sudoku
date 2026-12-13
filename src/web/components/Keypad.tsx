import { DIGITS } from '../../core/index.ts';
import type { Digit } from '../../core/types.ts';
import {
  getRemainingDigitCounts,
  type GameState,
  type InputMode,
} from '../state/game-store.ts';
import { CheckIcon } from './Icons.tsx';
import styles from './Keypad.module.css';

export interface KeypadProps {
  readonly game: GameState;
  readonly onPressDigit: (digit: Digit) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onErase: () => void;
  readonly onToggleNotes: () => void;
  readonly onFillNotes: () => void;
  readonly onStepHint: () => void;
  readonly onPlacementHint: () => void;
  readonly onChangeInputMode: (mode: InputMode) => void;
}

export function Keypad({
  game,
  onPressDigit,
  onUndo,
  onRedo,
  onErase,
  onToggleNotes,
  onFillNotes,
  onStepHint,
  onPlacementHint,
  onChangeInputMode,
}: KeypadProps) {
  const disabled = game.status !== 'playing' || game.isPaused;
  const remaining = getRemainingDigitCounts(game.grid);

  return (
    <section className={styles.keypad} aria-label="输入控制区">
      <div className={styles.modeRow}>
        <div className={styles.modeSwitch} role="group" aria-label="输入模式">
          <button
            type="button"
            className={`${styles.modeBtn} ${game.inputMode === 'cell-first' ? styles.modeBtnActive : ''}`}
            onClick={() => onChangeInputMode('cell-first')}
            aria-pressed={game.inputMode === 'cell-first'}
          >
            先选格再填数
          </button>
          <button
            type="button"
            className={`${styles.modeBtn} ${game.inputMode === 'digit-first' ? styles.modeBtnActive : ''}`}
            onClick={() => onChangeInputMode('digit-first')}
            aria-pressed={game.inputMode === 'digit-first'}
          >
            先锁数再连点
            {game.inputMode === 'digit-first' && game.activeDigit !== null
              ? ` · ${game.activeDigit}`
              : ''}
          </button>
        </div>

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
          const left = remaining[digit];
          const isLocked = game.inputMode === 'digit-first' && game.activeDigit === digit;
          const isDone = left === 0;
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
          title="重做 (Ctrl/Cmd+Shift+Z)"
        >
          重做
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
          className={styles.toolBtn}
          onClick={onFillNotes}
          disabled={disabled}
          title="为所有空格一键填满合法候选数"
        >
          一键候选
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
