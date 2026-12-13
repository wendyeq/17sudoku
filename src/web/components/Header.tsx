import { DIFFICULTY_TIERS, TECHNIQUE_INFO } from '../../core/index.ts';
import type { DifficultyTier } from '../../core/types.ts';
import type { GameState, ResolvedTheme, ThemeMode } from '../state/game-store.ts';
import { TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from '../utils/format.ts';
import styles from './Header.module.css';

export interface HeaderProps {
  readonly game: GameState | null;
  readonly activeTier: DifficultyTier;
  readonly isDaily: boolean;
  readonly dailyDateKey: string;
  readonly dailyCompleted: boolean;
  readonly theme: ThemeMode;
  readonly resolvedTheme: ResolvedTheme;
  readonly loading: boolean;
  readonly compactHeader?: boolean;
  readonly onSelectTier: (tier: DifficultyTier) => void;
  readonly onStartDaily: () => void;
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
  dailyDateKey,
  dailyCompleted,
  theme,
  resolvedTheme,
  loading,
  compactHeader = false,
  onSelectTier,
  onStartDaily,
  onNewGame,
  onTogglePause,
  onCycleTheme,
  onOpenStats,
  onOpenSettings,
}: HeaderProps) {
  const maxLevel = game ? TECHNIQUE_INFO[game.entry.maxTech].level : null;
  const puzzleTag = game
    ? game.source.kind === 'daily'
      ? `每日 ${game.source.dateKey} · ${TIER_LABELS[game.source.tier].shortZh}`
      : `#${game.source.puzzleIndex + 1} · ${maxLevel === 99 ? 'G' : `L${maxLevel}`}`
    : '加载中…';

  return (
    <header className={styles.header}>
      <div className={styles.topBar}>
        <div className={styles.brandGroup}>
          {compactHeader ? null : (
            <>
              <span className={styles.logoMark} aria-hidden="true">
                17
              </span>
              <span className={styles.brandTitle}>Sudoku</span>
            </>
          )}
          <button
            type="button"
            className={`${styles.dailyBtn} ${compactHeader ? styles.dailyBtnCompact : ''} ${isDaily ? styles.dailyBtnActive : ''}`}
            onClick={onStartDaily}
            disabled={loading}
            title={`每日挑战 (${dailyDateKey})`}
          >
            <span>{compactHeader ? '每日挑战' : '每日'}</span>
            {dailyCompleted ? (
              <span className={styles.dailyCheck} aria-label="今日已完成">
                ✓
              </span>
            ) : null}
          </button>
        </div>

        <div className={styles.iconActions}>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.themeBtn}`}
            onClick={onCycleTheme}
            aria-label={
              theme === 'auto'
                ? `切换主题（当前：自动 · ${THEME_LABEL[resolvedTheme]}）`
                : `切换主题（当前：${THEME_LABEL[resolvedTheme]}）`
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
            aria-label="统计数据"
            title="统计数据"
          >
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true">
              <path
                d="M3.5 16.5V10.5M8.5 16.5V5.5M13.5 16.5V8.5M16.5 16.5H2.5"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onOpenSettings}
            aria-label="设置"
            title="设置"
          >
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true">
              <circle cx="10" cy="10" r="2.6" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M10 2.8v1.7M10 15.5v1.7M2.8 10h1.7M15.5 10h1.7M4.9 4.9l1.2 1.2M13.9 13.9l1.2 1.2M15.1 4.9l-1.2 1.2M6.1 13.9l-1.2 1.2"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>

      <div className={styles.tierRow}>
        <div className={styles.tierTabs} role="tablist" aria-label="难度选择">
          {DIFFICULTY_TIERS.map((tier) => {
            const active = !isDaily && activeTier === tier;
            return (
              <button
                key={tier}
                type="button"
                role="tab"
                aria-selected={active}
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

      <div className={styles.metaBar}>
        <div className={styles.metaLeft}>
          <span className={styles.puzzleBadge}>{puzzleTag}</span>
          {game ? (
            <span className={styles.modeTag}>
              {game.errorMode === 'solution' ? `错格 ${game.mistakes}` : '仅标冲突'}
            </span>
          ) : null}
        </div>

        <div className={styles.metaRight}>
          <span className={styles.timer} aria-label="已用时间">
            {formatDuration(game?.elapsedSec ?? 0)}
          </span>
          <button
            type="button"
            className={styles.pauseBtn}
            onClick={onTogglePause}
            disabled={!game || game.status !== 'playing'}
            aria-label={game?.isPaused ? '继续游戏' : '暂停游戏'}
          >
            {game?.isPaused ? '继续' : '暂停'}
          </button>
        </div>
      </div>
    </header>
  );
}
