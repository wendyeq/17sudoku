import { useEffect, useRef } from 'react';
import type { GameState, PlayerStats } from '../state/game-store.ts';
import { formatDuration } from '../utils/format.ts';
import { buildWinSummary, type WinContext } from '../utils/win-summary.ts';
import { CheckIcon, StarIcon } from './Icons.tsx';
import styles from './WinHonorOverlay.module.css';

export interface WinHonorOverlayProps {
  readonly game: GameState;
  readonly stats: PlayerStats;
  readonly winContext: WinContext;
  readonly loading: boolean;
  readonly onNextPuzzle: () => void;
  readonly onDismissToBoard: () => void;
}

export function WinHonorOverlay({
  game,
  stats,
  winContext,
  loading,
  onNextPuzzle,
  onDismissToBoard,
}: WinHonorOverlayProps) {
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    nextBtnRef.current?.focus();
  }, []);

  const summary = buildWinSummary(game, stats, winContext);
  const isDaily = game.source.kind === 'daily';
  const isClue17 = summary.tier === 'clue17';
  const isHighlight = summary.tier === 'highlight';

  return (
    <div className={styles.overlay} role="region" aria-label="通关荣誉庆祝">
      <div className={`${styles.card} ${isClue17 ? styles.cardClue17 : ''}`}>
        <div className={styles.emblemWrap} aria-hidden="true">
          {isHighlight || isClue17 ? (
            <span className={`${styles.emblemRing} ${isClue17 ? styles.emblemRingClue17 : ''}`} />
          ) : null}
          <div
            className={`${styles.emblemCore} ${
              isClue17
                ? styles.emblemCoreClue17
                : isHighlight
                  ? styles.emblemCoreHighlight
                  : styles.emblemCoreStandard
            }`}
          >
            {isClue17 ? (
              <span className={styles.emblemNum}>17</span>
            ) : isHighlight ? (
              <StarIcon size={20} />
            ) : (
              <CheckIcon size={20} />
            )}
          </div>
        </div>

        <h2 className={styles.title}>{summary.headline}</h2>
        <p className={styles.subtitle}>{summary.subtitle}</p>

        {summary.streakFlip ? (
          <div className={styles.streakFlip} aria-live="polite">
            <span aria-hidden="true">🔥</span>
            {summary.streakFlip.from === 0 && summary.streakFlip.to === 1 ? (
              <span className={styles.streakNew}>连胜开启 · 第 1 天</span>
            ) : (
              <>
                <span>连续打卡</span>
                <span className={styles.streakOld}>{summary.streakFlip.from}</span>
                <span aria-hidden="true">→</span>
                <span className={styles.streakNew}>{summary.streakFlip.to} 天</span>
              </>
            )}
          </div>
        ) : isDaily && stats.daily.currentStreak > 0 ? (
          <div className={styles.streakStatic}>
            <span aria-hidden="true">🔥</span>
            <span>连续打卡 {stats.daily.currentStreak} 天</span>
          </div>
        ) : null}

        {summary.chips.length > 0 ? (
          <div className={styles.chips}>
            {summary.chips.map((chip) => (
              <span
                key={chip.text}
                className={`${styles.chip} ${chip.tone === 'gold' ? styles.chipGold : styles.chipGreen}`}
              >
                {chip.tone === 'gold' ? <StarIcon size={10} /> : null}
                <span>{chip.text}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className={styles.metrics}>
          <div className={styles.metricItem}>
            <span className={styles.metricVal}>{formatDuration(game.elapsedSec)}</span>
            <span className={styles.metricLbl}>用时</span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricVal}>{game.mistakes}</span>
            <span className={styles.metricLbl}>失误</span>
          </div>
          <div className={styles.metricItem}>
            <span className={styles.metricVal}>{game.hintsUsed}</span>
            <span className={styles.metricLbl}>提示</span>
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={onDismissToBoard}
            disabled={loading}
          >
            欣赏终盘
          </button>
          <button
            ref={nextBtnRef}
            type="button"
            className={`${styles.primaryBtn} ${isClue17 ? styles.primaryBtnClue17 : ''}`}
            onClick={onNextPuzzle}
            disabled={loading}
          >
            {summary.nextLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
