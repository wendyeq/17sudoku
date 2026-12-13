import { useState } from 'react';
import { DIFFICULTY_TIERS } from '../../core/index.ts';
import type { PlayerStats } from '../state/game-store.ts';
import { TIER_LABELS } from '../state/techniques.ts';
import { formatDuration, formatPercent } from '../utils/format.ts';
import { DailyCalendar } from './DailyCalendar.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import styles from './StatsDialog.module.css';

export interface StatsDialogProps {
  readonly open: boolean;
  readonly stats: PlayerStats;
  readonly todayDateKey: string;
  readonly onClose: () => void;
  readonly onResetStats: () => void;
}

export function StatsDialog({
  open,
  stats,
  todayDateKey,
  onClose,
  onResetStats,
}: StatsDialogProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const doneToday = stats.daily.completedDates.includes(todayDateKey);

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
            <span className={styles.confirmText}>确认清空所有统计与打卡记录？</span>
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
        />
      </section>

      <section className={styles.tierSection} aria-label="四档难度统计">
        <div className={styles.sectionTitle}>四档通关成绩</div>
        <div className={styles.tierList}>
          {DIFFICULTY_TIERS.map((tier) => {
            const t = stats.tiers[tier];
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
                  <div>
                    <span className={styles.k}>无错率</span>
                    <span className={styles.v}>
                      {formatPercent(t.mistakeFreeCount, t.completedCount)}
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
