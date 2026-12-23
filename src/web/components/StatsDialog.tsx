import { useState } from 'react';
import { DIFFICULTY_TIERS } from '../../core/constants.ts';
import { DIAGONAL_TIERS } from '../../core/variants.ts';
import { createEmptyTierStats, type PlayerStats } from '../state/game-store.ts';
import { TIER_LABELS } from '../state/tier-labels.ts';
import { formatDuration } from '../utils/format.ts';
import { DailyCalendar } from './DailyCalendar.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import styles from './StatsDialog.module.css';

export interface StatsDialogProps {
  readonly open: boolean;
  readonly stats: PlayerStats;
  readonly todayDateKey: string;
  readonly clue17SolvedCount?: number;
  readonly clue17TotalCount?: number;
  readonly onClose: () => void;
  readonly onResetStats: () => void;
}

export function StatsDialog({
  open,
  stats,
  todayDateKey,
  clue17SolvedCount = 0,
  clue17TotalCount = 1000,
  onClose,
  onResetStats,
}: StatsDialogProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const doneToday = stats.daily.completedDates.includes(todayDateKey);
  const safeClue17Total = Math.max(1, clue17TotalCount);
  const safeClue17Solved = Math.max(0, Math.min(clue17SolvedCount, safeClue17Total));
  const clue17Pct = (safeClue17Solved / safeClue17Total) * 100;
  const clue17PercentLabel =
    safeClue17Solved === 0
      ? ''
      : clue17Pct >= 100
        ? '100%'
        : clue17Pct < 0.1
          ? '<0.1%'
          : `${clue17Pct.toFixed(1)}%`;
  const clue17BarWidth =
    safeClue17Solved === 0 ? 0 : Math.max(2, Math.min(100, clue17Pct));

  const handleClose = () => {
    setConfirmReset(false);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      title="通关统计"
      onClose={handleClose}
      footer={
        confirmReset ? (
          <div className={styles.confirmRow}>
            <span className={styles.confirmText}>确认清空统计、打卡与 17 提示攻克记录？</span>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={() => setConfirmReset(false)}
              autoFocus
            >
              取消
            </button>
            <button
              type="button"
              className={styles.dangerBtn}
              onClick={() => {
                onResetStats();
                setConfirmReset(false);
              }}
            >
              确认清空
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.subtleBtn}
            onClick={() => setConfirmReset(true)}
          >
            重置统计
          </button>
        )
      }
    >
      <section className={styles.dailyCard} aria-label="每日挑战打卡">
        <div className={styles.dailyHeader}>
          <span className={styles.sectionTitle}>每日挑战</span>
          <span className={doneToday ? styles.badgeDone : styles.badgePending}>
            {doneToday ? `${todayDateKey} 已打卡` : `${todayDateKey} 未完成`}
          </span>
        </div>
        <div className={styles.dailyGrid}>
          <div className={styles.metricBox}>
            <span className={styles.metricValue}>{stats.daily.currentStreak}</span>
            <span className={styles.metricLabel}>当前连胜</span>
          </div>
          <div className={styles.metricBox}>
            <span className={styles.metricValue}>{stats.daily.bestStreak}</span>
            <span className={styles.metricLabel}>最佳连胜</span>
          </div>
          <div className={styles.metricBox}>
            <span className={styles.metricValue}>{stats.daily.totalCompleted}</span>
            <span className={styles.metricLabel}>累计打卡</span>
          </div>
        </div>
        <DailyCalendar
          completedDates={stats.daily.completedDates}
          todayDateKey={todayDateKey}
          stats={stats}
          clue17SolvedCount={safeClue17Solved}
          clue17TotalCount={safeClue17Total}
        />
      </section>

      <section className={styles.tierSection} aria-label="四档难度统计">
        <div className={styles.sectionTitle}>四档通关成绩</div>
        <div className={styles.tierList}>
          {DIFFICULTY_TIERS.map((tier) => {
            const t = stats.tiers[tier];
            const isClue17 = tier === 'clue17';
            const avgSec =
              t.completedCount > 0 ? Math.round(t.totalTimeSec / t.completedCount) : null;
            return (
              <div
                key={tier}
                className={`${styles.tierCard} ${isClue17 ? styles.tierCardClue17 : ''}`}
              >
                <div className={styles.tierHead}>
                  <span className={styles.tierName}>{TIER_LABELS[tier].zh}</span>
                  <span className={styles.tierCount}>通关 {t.completedCount} 局</span>
                </div>
                <div className={styles.tierMetrics}>
                  <div>
                    <span className={styles.k}>最快</span>
                    <span className={styles.v}>
                      {t.bestTimeSec !== null ? formatDuration(t.bestTimeSec) : '—'}
                    </span>
                  </div>
                  <div>
                    <span className={styles.k}>平均</span>
                    <span className={styles.v}>
                      {avgSec !== null ? formatDuration(avgSec) : '—'}
                    </span>
                  </div>
                </div>
                {isClue17 ? (
                  <div className={styles.clue17Hall} aria-label="17 提示殿堂攻克进度">
                    <div className={styles.clue17HallHead}>
                      <span className={styles.clue17HallLabel}>17 提示殿堂</span>
                      <span className={styles.clue17HallCount}>
                        已攻克 <strong>{safeClue17Solved}</strong> / {safeClue17Total} 题
                        {clue17PercentLabel ? `（${clue17PercentLabel}）` : ''}
                      </span>
                    </div>
                    <div
                      className={styles.clue17Track}
                      role="progressbar"
                      aria-label="17 提示独立题库攻克进度"
                      aria-valuenow={safeClue17Solved}
                      aria-valuemin={0}
                      aria-valuemax={safeClue17Total}
                    >
                      <div
                        className={styles.clue17Fill}
                        style={{ width: `${clue17BarWidth}%` }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className={styles.tierSection} aria-label="对角线数独统计" style={{ marginTop: 14 }}>
        <div className={styles.sectionTitle}>对角线通关成绩</div>
        <div className={styles.tierList}>
          {DIAGONAL_TIERS.map((tier) => {
            const t = stats.diagonal?.[tier] ?? createEmptyTierStats();
            const avgSec =
              t.completedCount > 0 ? Math.round(t.totalTimeSec / t.completedCount) : null;
            return (
              <div key={tier} className={styles.tierCard}>
                <div className={styles.tierHead}>
                  <span className={styles.tierName}>{TIER_LABELS[tier].zh}</span>
                  <span className={styles.tierCount}>通关 {t.completedCount} 局</span>
                </div>
                <div className={styles.tierMetrics}>
                  <div>
                    <span className={styles.k}>最快</span>
                    <span className={styles.v}>
                      {t.bestTimeSec !== null ? formatDuration(t.bestTimeSec) : '—'}
                    </span>
                  </div>
                  <div>
                    <span className={styles.k}>平均</span>
                    <span className={styles.v}>
                      {avgSec !== null ? formatDuration(avgSec) : '—'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </ModalDialog>
  );
}
