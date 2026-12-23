import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { DIGITS } from '../../core/constants.ts';
import type { Digit } from '../../core/types.ts';
import {
  getErrorCells,
  hasAnyVisibleNotes,
  resolveGameVariant,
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
    if (disabled) return;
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
    if (disabled) return;
    if (lastPointerDigitRef.current === digit && e.detail !== 0) {
      lastPointerDigitRef.current = null;
      return;
    }
    lastPointerDigitRef.current = null;
    flashPressed(`digit:${digit}`);
    onPressDigit(digit);
  };
  const hasNotes = hasAnyVisibleNotes(game.grid, game.notes, resolveGameVariant(game));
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
            data-pressed={pressedKey === 'mode:cell' ? 'true' : undefined}
            className={`${styles.modeBtn} ${game.inputMode === 'cell-first' ? styles.modeBtnActive : ''}`}
            onPointerDown={(e) => handleAuxPointerDown('mode:cell', e)}
            onClick={() => onChangeInputMode('cell-first')}
            disabled={disabled}
            aria-pressed={game.inputMode === 'cell-first'}
          >
            先选格再填数
          </button>
          <button
            type="button"
            data-pressed={pressedKey === 'mode:digit' ? 'true' : undefined}
            className={`${styles.modeBtn} ${game.inputMode === 'digit-first' ? styles.modeBtnActive : ''}`}
            onPointerDown={(e) => handleAuxPointerDown('mode:digit', e)}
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
            data-pressed={pressedKey === 'bivalue' ? 'true' : undefined}
            className={`${styles.notesToggle} ${highlightBivalue ? styles.notesToggleActive : ''}`}
            onPointerDown={(e) => handleAuxPointerDown('bivalue', e)}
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
          data-pressed={pressedKey === 'notes' ? 'true' : undefined}
          className={`${styles.notesToggle} ${game.notesMode ? styles.notesToggleActive : ''}`}
          onPointerDown={(e) => handleAuxPointerDown('notes', e)}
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
              data-pressed={pressedKey === `digit:${digit}` ? 'true' : undefined}
              className={`${styles.digitBtn} ${isLocked ? styles.digitLocked : ''} ${
                isDone && !isLocked ? styles.digitDone : ''
              }`}
              onPointerDown={(e) => handleDigitPointerDown(digit, e)}
              onPointerCancel={() => handleDigitPointerCancel(digit)}
              onClick={(e) => handleDigitClick(digit, e)}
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
          data-pressed={pressedKey === 'undo' ? 'true' : undefined}
          className={styles.toolBtn}
          onPointerDown={(e) => handleAuxPointerDown('undo', e)}
          onClick={onUndo}
          disabled={disabled || game.undoStack.length === 0}
          title="撤销 (Ctrl/Cmd+Z)"
        >
          撤销
        </button>
        <button
          type="button"
          data-pressed={pressedKey === 'redo' ? 'true' : undefined}
          className={styles.toolBtn}
          onPointerDown={(e) => handleAuxPointerDown('redo', e)}
          onClick={onRedo}
          disabled={disabled || game.redoStack.length === 0}
          title="恢复 (Ctrl/Cmd+Shift+Z)"
        >
          恢复
        </button>
        <button
          type="button"
          data-pressed={pressedKey === 'erase' ? 'true' : undefined}
          className={styles.toolBtn}
          onPointerDown={(e) => handleAuxPointerDown('erase', e)}
          onClick={onErase}
          disabled={disabled || game.selectedCell === null}
          title="擦除当前格 (Backspace / Delete)"
        >
          擦除
        </button>
        <button
          type="button"
          data-pressed={pressedKey === 'all-notes' ? 'true' : undefined}
          className={`${styles.toolBtn} ${hasNotes ? styles.clearNotesBtn : ''}`}
          onPointerDown={(e) => handleAuxPointerDown('all-notes', e)}
          onClick={onToggleAllNotes}
          disabled={disabled}
          title={hasNotes ? '清空盘面全部候选数' : '为所有空格一键填满合法候选数'}
        >
          {hasNotes ? '清空候选' : '一键候选'}
        </button>
        <button
          type="button"
          data-pressed={pressedKey === 'step-hint' ? 'true' : undefined}
          className={`${styles.toolBtn} ${styles.hintBtn}`}
          onPointerDown={(e) => handleAuxPointerDown('step-hint', e)}
          onClick={onStepHint}
          disabled={disabled}
          title="单步逻辑提示 (H)"
        >
          提示一步
        </button>
        <button
          type="button"
          data-pressed={pressedKey === 'placement-hint' ? 'true' : undefined}
          className={`${styles.toolBtn} ${styles.hintBtn}`}
          onPointerDown={(e) => handleAuxPointerDown('placement-hint', e)}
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
