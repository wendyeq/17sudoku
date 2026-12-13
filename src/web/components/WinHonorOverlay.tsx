import { useEffect, useRef } from 'react';
import type { GameState, PlayerStats } from '../state/game-store.ts';
import { formatDuration } from '../utils/format.ts';
import { buildWinSummary, type WinContext } from '../utils/win-summary.ts';
import { StarIcon, TrophyIcon } from './Icons.tsx';
import styles from './WinHonorOverlay.module.css';

export interface WinHonorOverlayProps {
  readonly game: GameState;
  readonly stats: PlayerStats;
  readonly winContext: Pick<WinContext, 'isNewBest' | 'previousBestSec' | 'previousAvgSec'>;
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

  return (
    <div className={styles.overlay} role="region" aria-label="通关荣誉庆祝">
      <div className={styles.card}>
        <div className={styles.emblemWrap} aria-hidden="true">
          <span className={styles.emblemRing} />
          <div className={styles.emblemCore}>
            <TrophyIcon size={22} />
          </div>
        </div>

        <h2 className={styles.title}>{summary.headline}</h2>
        <p className={styles.subtitle}>{summary.subtitle}</p>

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
            <span className={styles.metricLbl}>错格</span>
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
            className={styles.primaryBtn}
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
