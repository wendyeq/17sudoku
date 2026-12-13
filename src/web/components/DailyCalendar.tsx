import { useEffect, useMemo, useState } from 'react';
import type { PlayerStats } from '../state/game-store.ts';
import { getBrandMilestoneCards, getMonthlyStampStatus } from '../utils/milestones.ts';
import styles from './DailyCalendar.module.css';

export interface DailyCalendarProps {
  readonly completedDates: readonly string[];
  readonly todayDateKey: string;
  readonly stats: PlayerStats;
  readonly clue17SolvedCount?: number;
  readonly clue17TotalCount?: number;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

function parseYearMonth(dateKey: string): { readonly year: number; readonly month: number } {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(dateKey);
  if (match) {
    return {
      year: Number.parseInt(match[1]!, 10),
      month: Number.parseInt(match[2]!, 10),
    };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function DailyCalendar({
  completedDates,
  todayDateKey,
  stats,
  clue17SolvedCount,
  clue17TotalCount,
}: DailyCalendarProps) {
  const todayYM = useMemo(() => parseYearMonth(todayDateKey), [todayDateKey]);
  const [viewYM, setViewYM] = useState(todayYM);

  useEffect(() => {
    setViewYM(todayYM);
  }, [todayYM.year, todayYM.month]);

  const completedSet = useMemo(() => new Set(completedDates), [completedDates]);

  const stamp = useMemo(
    () => getMonthlyStampStatus(completedDates, viewYM.year, viewYM.month),
    [completedDates, viewYM.year, viewYM.month],
  );

  const milestones = useMemo(
    () =>
      getBrandMilestoneCards(stats, {
        clue17SolvedCount,
        clue17TotalCount,
      }),
    [stats, clue17SolvedCount, clue17TotalCount],
  );

  const canGoNext =
    viewYM.year < todayYM.year ||
    (viewYM.year === todayYM.year && viewYM.month < todayYM.month);

  const handlePrevMonth = () => {
    setViewYM((cur) =>
      cur.month === 1
        ? { year: cur.year - 1, month: 12 }
        : { year: cur.year, month: cur.month - 1 },
    );
  };

  const handleNextMonth = () => {
    if (!canGoNext) return;
    setViewYM((cur) =>
      cur.month === 12
        ? { year: cur.year + 1, month: 1 }
        : { year: cur.year, month: cur.month + 1 },
    );
  };

  const leadingBlanks = useMemo(() => {
    const firstDay = new Date(viewYM.year, viewYM.month - 1, 1).getDay();
    return (firstDay + 6) % 7; // Monday = 0, Sunday = 6
  }, [viewYM.year, viewYM.month]);

  const monthPrefix = `${viewYM.year}-${String(viewYM.month).padStart(2, '0')}`;
  const days = useMemo(() => {
    return Array.from({ length: stamp.daysInMonth }, (_, i) => {
      const day = i + 1;
      const dateKey = `${monthPrefix}-${String(day).padStart(2, '0')}`;
      return {
        day,
        dateKey,
        done: completedSet.has(dateKey),
        isToday: dateKey === todayDateKey,
        isFuture: dateKey > todayDateKey,
      };
    });
  }, [stamp.daysInMonth, monthPrefix, completedSet, todayDateKey]);

  const isCurrentMonth = viewYM.year === todayYM.year && viewYM.month === todayYM.month;
  const monthScope = isCurrentMonth ? '本月' : `${viewYM.month} 月`;
  const stampText = stamp.fullMonth
    ? `${monthScope}全勤 · ${stamp.completedCount}/${stamp.daysInMonth}`
    : stamp.achieved
      ? `${monthScope} 17 天印章 · ${stamp.completedCount} 天`
      : `${monthScope} 17 天印章 · ${stamp.completedCount}/${stamp.target}`;

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <div className={styles.navGroup}>
          <button
            type="button"
            className={styles.navBtn}
            onClick={handlePrevMonth}
            aria-label="查看上个月"
          >
            ‹
          </button>
          <span className={styles.monthLabel}>
            {viewYM.year} 年 {viewYM.month} 月
          </span>
          <button
            type="button"
            className={styles.navBtn}
            onClick={handleNextMonth}
            disabled={!canGoNext}
            aria-label="查看下个月"
          >
            ›
          </button>
        </div>

        <span
          className={`${styles.stamp} ${
            stamp.fullMonth
              ? styles.stampFull
              : stamp.achieved
                ? styles.stampLit
                : styles.stampPending
          }`}
        >
          {stampText}
        </span>
      </div>

      <div
        className={styles.grid}
        role="group"
        aria-label={`${viewYM.year} 年 ${viewYM.month} 月每日挑战打卡月历`}
      >
        {WEEKDAYS.map((w) => (
          <span key={w} className={styles.weekday} aria-hidden="true">
            {w}
          </span>
        ))}
        {Array.from({ length: leadingBlanks }, (_, i) => (
          <span key={`blank-${i}`} className={styles.emptyCell} aria-hidden="true" />
        ))}
        {days.map((item) => {
          const classes = [styles.dayCell];
          if (item.done) classes.push(styles.dayDone);
          if (item.isToday) classes.push(styles.dayToday);
          if (item.isFuture) classes.push(styles.dayFuture);
          return (
            <span
              key={item.dateKey}
              className={classes.join(' ')}
              aria-label={`${item.dateKey}${item.isToday ? '，今天' : ''}${item.done ? '，已打卡' : '，未打卡'}`}
              title={`${item.dateKey}${item.done ? ' · 已打卡' : ''}`}
            >
              {item.day}
            </span>
          );
        })}
      </div>

      <div className={styles.milestoneRow} aria-label="17 品牌里程碑">
        {milestones.map((m) => (
          <div
            key={m.id}
            className={`${styles.milestoneBox} ${m.achieved ? styles.milestoneLit : ''}`}
          >
            <strong className={styles.milestoneTitle}>{m.title}</strong>
            <span className={styles.milestoneDetail}>{m.detail}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
