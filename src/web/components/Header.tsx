import { DIFFICULTY_TIERS, TECHNIQUE_INFO } from '../../core/index.ts';
import type { DifficultyTier, DrillLevel } from '../../core/types.ts';
import { formatDailyIssueTag } from '../packs/daily.ts';
import {
  DRILL_LEVELS,
  DRILL_LEVEL_META,
  type DrillState,
  type DrillStats,
} from '../state/drill-store.ts';
import type { GameState, ResolvedTheme, ThemeMode } from '../state/game-store.ts';
import { TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from '../utils/format.ts';
import styles from './Header.module.css';
import { BrandLogoIcon, CheckIcon, SettingsIcon, StatsIcon } from './Icons.tsx';

export interface HeaderProps {
  readonly game: GameState | null;
  readonly activeTier: DifficultyTier;
  readonly isDaily: boolean;
  readonly isDrill: boolean;
  readonly drillLevel: DrillLevel;
  readonly drill: DrillState | null;
  readonly drillStats: DrillStats;
  readonly dailyDateKey: string;
  readonly dailyCompleted: boolean;
  readonly theme: ThemeMode;
  readonly resolvedTheme: ResolvedTheme;
  readonly loading: boolean;
  readonly compactHeader?: boolean;
  readonly onSelectTier: (tier: DifficultyTier) => void;
  readonly onStartDaily: () => void;
  readonly onOpenDrill: () => void;
  readonly onSelectDrillLevel: (level: DrillLevel) => void;
  readonly onNextDrill: () => void;
  readonly onNewGame: () => void;
  readonly onTogglePause: () => void;
  readonly onCycleTheme: () => void;
  readonly onOpenStats: () => void;
  readonly onOpenSettings: () => void;
}

const THEME_LABEL: Record<ResolvedTheme, string> = {
  eyecare: '护眼',
  dark: '暗黑',
  light: '亮色',
};

export function Header({
  game,
  activeTier,
  isDaily,
  isDrill,
  drillLevel,
  drill,
  drillStats,
  dailyDateKey,
  dailyCompleted,
  theme,
  resolvedTheme,
  loading,
  compactHeader = false,
  onSelectTier,
  onStartDaily,
  onOpenDrill,
  onSelectDrillLevel,
  onNextDrill,
  onNewGame,
  onTogglePause,
  onCycleTheme,
  onOpenStats,
  onOpenSettings,
}: HeaderProps) {
  const maxLevel = game ? TECHNIQUE_INFO[game.entry.maxTech].level : null;
  const puzzleTag = isDrill
    ? drill
      ? `道场 #${drill.puzzleIndex + 1} · ${drill.endgame.chain.depth}步链`
      : '生成残局中…'
    : game
      ? game.source.kind === 'daily'
        ? `${formatDailyIssueTag(game.source.dateKey)} · ${TIER_LABELS[game.source.tier].shortZh}`
        : `#${game.source.puzzleIndex + 1} · ${maxLevel === 99 ? 'G' : `L${maxLevel}`}`
      : '加载中…';

  const dailyLabel = compactHeader ? '每日' : '每日';
  const drillLabel = '道场';

  return (
    <header className={styles.header}>
      <div className={styles.topBar}>
        <div className={styles.brandGroup}>
          {compactHeader ? null : (
            <>
              <span className={styles.logoMark} aria-hidden="true">
                <BrandLogoIcon size={26} />
              </span>
              <h1 className={styles.brandTitle}>Sudoku</h1>
            </>
          )}
          <button
            type="button"
            className={`${styles.dailyBtn} ${compactHeader ? styles.dailyBtnCompact : ''} ${!isDrill && isDaily ? styles.dailyBtnActive : ''}`}
            onClick={onStartDaily}
            disabled={loading}
            aria-label={
              dailyCompleted
                ? `每日挑战（${dailyDateKey}，今日已打卡）`
                : `每日挑战（${dailyDateKey}）`
            }
            title={
              dailyCompleted
                ? `每日挑战 (${dailyDateKey} · 今日已打卡)`
                : `每日挑战 (${dailyDateKey})`
            }
          >
            <span>{dailyLabel}</span>
            {dailyCompleted ? (
              <span className={styles.dailyCheck} aria-hidden="true">
                <CheckIcon size={13} />
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className={`${styles.dailyBtn} ${compactHeader ? styles.dailyBtnCompact : ''} ${isDrill ? styles.dailyBtnActive : ''}`}
            onClick={onOpenDrill}
            disabled={loading}
            aria-pressed={isDrill}
            aria-label="双值格反证道场"
            title="双值格反证道场 · 残局短链刻意练习"
          >
            <span>{drillLabel}</span>
          </button>
        </div>

        <div className={styles.iconActions}>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.themeBtn}`}
            onClick={onCycleTheme}
            aria-label={
              theme === 'auto'
                ? `${THEME_LABEL[resolvedTheme]}（切换主题，当前跟随系统）`
                : `${THEME_LABEL[resolvedTheme]}（切换主题）`
            }
            title={
              theme === 'auto'
                ? `主题：跟随系统（当前：${THEME_LABEL[resolvedTheme]}）· 点击切换`
                : `主题：${THEME_LABEL[resolvedTheme]} · 点击切换`
            }
          >
            <span
              className={styles.themeSwatch}
              data-resolved={resolvedTheme}
              aria-hidden="true"
            />
            <span className={styles.themePill}>{THEME_LABEL[resolvedTheme]}</span>
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onOpenStats}
            aria-label="通关统计"
            title="通关统计"
          >
            <StatsIcon size={17} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onOpenSettings}
            aria-label="偏好设置"
            title="偏好设置"
          >
            <SettingsIcon size={17} />
          </button>
        </div>
      </div>

      {isDrill ? (
        <div className={styles.tierRow}>
          <div className={`${styles.tierTabs} ${styles.tierTabs3}`} role="group" aria-label="道场梯度">
            {DRILL_LEVELS.map((lvl) => {
              const active = drillLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.tierTab} ${active ? styles.tierTabActive : ''}`}
                  onClick={() => onSelectDrillLevel(lvl)}
                  disabled={loading}
                  title={DRILL_LEVEL_META[lvl].subZh}
                >
                  {DRILL_LEVEL_META[lvl].shortZh}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={styles.newGameBtn}
            onClick={onNextDrill}
            disabled={loading}
          >
            换一题
          </button>
        </div>
      ) : (
        <div className={styles.tierRow}>
          <div className={styles.tierTabs} role="group" aria-label="难度选择">
            {DIFFICULTY_TIERS.map((tier) => {
              const active = !isDaily && activeTier === tier;
              return (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.tierTab} ${active ? styles.tierTabActive : ''}`}
                  onClick={() => onSelectTier(tier)}
                  disabled={loading}
                >
                  {TIER_LABELS[tier].zh}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className={styles.newGameBtn}
            onClick={onNewGame}
            disabled={loading}
          >
            新局
          </button>
        </div>
      )}

      <div className={styles.metaBar}>
        <div className={styles.metaLeft}>
          <span
            className={`${styles.puzzleBadge} ${isDrill || isDaily ? styles.puzzleBadgeDaily : ''}`}
            title={
              isDrill
                ? DRILL_LEVEL_META[drillLevel].subZh
                : game?.source.kind === 'daily'
                  ? `每日挑战 ${game.source.dateKey}`
                  : undefined
            }
          >
            {puzzleTag}
          </span>
          {isDrill && drill ? (
            <span className={styles.modeTag}>
              {drill.scratchMode ? '蓝色草稿中' : `剩 ${drill.endgame.emptyCount} 格`}
            </span>
          ) : !isDrill && game ? (
            <span className={styles.modeTag}>
              {game.errorMode === 'solution' ? `失误 ${game.mistakes}` : '仅标冲突'}
            </span>
          ) : null}
        </div>

        <div className={styles.metaRight}>
          {isDrill ? (
            <>
              <span className={styles.modeTag}>今日 {drillStats.todaySolved}</span>
              <span className={styles.modeTag}>连击 {drillStats.currentStreak}</span>
            </>
          ) : (
            <>
              <span className={styles.timer} aria-label="已用时间">
                {formatDuration(game?.elapsedSec ?? 0)}
              </span>
              {game?.status === 'won' ? (
                <span className={styles.wonBadge} role="status">
                  <CheckIcon size={11} />
                  <span>已通关</span>
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.pauseBtn}
                  onClick={onTogglePause}
                  disabled={!game || game.status !== 'playing'}
                  aria-label={game?.isPaused ? '继续游戏' : '暂停游戏'}
                >
                  {game?.isPaused ? '继续' : '暂停'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
