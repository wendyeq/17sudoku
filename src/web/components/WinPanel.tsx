import { useEffect, useRef } from 'react';
import { formatDailyIssueTag } from '../packs/daily.ts';
import {
  resolveGameVariant,
  type GameState,
  type PlayerStats,
} from '../state/game-store.ts';
import { TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from '../utils/format.ts';
import { CheckIcon, StarIcon } from './Icons.tsx';
import styles from './WinPanel.module.css';

export interface WinPanelProps {
  readonly game: GameState;
  readonly stats: PlayerStats;
  readonly isNewBest: boolean;
  readonly honorOverlayOpen: boolean;
  readonly autoFocusNext: boolean;
  readonly loading: boolean;
  readonly onNextPuzzle: () => void;
  readonly onRestartGame: () => void;
  readonly onOpenStats: () => void;
  readonly onDismissHonor: () => void;
}

export function WinPanel({
  game,
  stats,
  isNewBest,
  honorOverlayOpen,
  autoFocusNext,
  loading,
  onNextPuzzle,
  onRestartGame,
  onOpenStats,
  onDismissHonor,
}: WinPanelProps) {
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!autoFocusNext || honorOverlayOpen) return;
    nextBtnRef.current?.focus();
  }, [autoFocusNext, honorOverlayOpen]);

  if (honorOverlayOpen) {
    return (
      <section className={styles.compactPanel} aria-label="通关快捷操作" role="region">
        <p className={styles.compactNote}>通关浮卡展示中 · 随时可切回终盘复盘</p>
        <div className={styles.secondaryRow}>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onDismissHonor}
            disabled={loading}
          >
            收起浮卡
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onOpenStats}
            disabled={loading}
          >
            查看统计
          </button>
        </div>
      </section>
    );
  }

  const isDiagonal = resolveGameVariant(game) === 'diagonal';
  const isDaily = !isDiagonal && game.source.kind === 'daily';
  const isClue17 = !isDiagonal && game.source.tier === 'clue17';
  const tierLabel = TIER_LABELS[game.source.tier].zh;
  const title = isDiagonal
    ? `对角线 · ${tierLabel} #${game.source.puzzleIndex + 1} 通关`
    : game.source.kind === 'daily'
      ? `${formatDailyIssueTag(game.source.dateKey)} 已完成 · ${tierLabel}`
      : `${tierLabel} #${game.source.puzzleIndex + 1} 通关`;
  const nextLabel = isDaily ? `开始${tierLabel}新局` : '下一题';
  const isCleanSolve = game.mistakes === 0 && game.hintsUsed === 0;

  return (
    <section
      className={`${styles.panel} ${isClue17 ? styles.panelClue17 : ''}`}
      aria-label="通关结算"
      role="region"
    >
      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <span
            className={`${styles.checkBadge} ${isClue17 ? styles.checkBadgeClue17 : ''}`}
            aria-hidden="true"
          >
            {isClue17 ? '17' : <CheckIcon size={13} />}
          </span>
          <h2 className={styles.title}>{title}</h2>
        </div>

        {isNewBest || isCleanSolve ? (
          <div className={styles.badgeGroup}>
            {isNewBest ? (
              <span className={styles.bestBadge}>
                <StarIcon size={11} />
                <span>新纪录</span>
              </span>
            ) : null}
            {isCleanSolve ? <span className={styles.cleanBadge}>零失误</span> : null}
          </div>
        ) : null}
      </div>

      <div className={styles.statsGrid}>
        <div className={styles.statCard}>
          <span className={styles.statVal}>{formatDuration(game.elapsedSec)}</span>
          <span className={styles.statLbl}>用时</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statVal}>{game.mistakes}</span>
          <span className={styles.statLbl}>失误</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statVal}>{game.hintsUsed}</span>
          <span className={styles.statLbl}>提示</span>
        </div>
      </div>

      {isDaily ? (
        <div className={styles.streakBar}>
          今日打卡已记录 · 当前连胜 <strong>{stats.daily.currentStreak}</strong> 天（最佳{' '}
          {stats.daily.bestStreak} 天）
        </div>
      ) : null}

      <div className={styles.actions}>
        <button
          ref={nextBtnRef}
          type="button"
          className={`${styles.primaryBtn} ${isClue17 ? styles.primaryBtnClue17 : ''}`}
          onClick={onNextPuzzle}
          disabled={loading}
        >
          {nextLabel}
        </button>

        <div className={styles.secondaryRow}>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onOpenStats}
            disabled={loading}
          >
            查看统计
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onRestartGame}
            disabled={loading}
          >
            重玩本局
          </button>
        </div>
      </div>
    </section>
  );
}
