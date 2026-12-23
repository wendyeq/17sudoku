import { DIFFICULTY_TIERS, TECHNIQUE_INFO } from '../../core/constants.ts';
import type {
  DiagonalTier,
  DifficultyTier,
  DrillLevel,
  SudokuVariant,
} from '../../core/types.ts';
import { DIAGONAL_TIERS } from '../../core/variants.ts';
import { formatDailyIssueTag } from '../packs/daily.ts';
import {
  DRILL_LEVELS,
  DRILL_LEVEL_META,
  type DrillState,
  type DrillStats,
} from '../state/drill-meta.ts';
import type { GameState } from '../state/board-state.ts';
import { TIER_LABELS } from '../state/tier-labels.ts';
import { formatDuration } from '../utils/format.ts';
import styles from './Header.module.css';
import { BrandLogoIcon, CheckIcon, PauseIcon, SettingsIcon, StatsIcon } from './Icons.tsx';

export interface HeaderProps {
  readonly game: GameState | null;
  readonly activeVariant: SudokuVariant;
  readonly activeTier: DifficultyTier;
  readonly activeDiagonalTier: DiagonalTier;
  readonly isDaily: boolean;
  readonly isDrill: boolean;
  readonly drillLevel: DrillLevel;
  readonly drill: DrillState | null;
  readonly drillStats: DrillStats;
  readonly dailyDateKey: string;
  readonly dailyCompleted: boolean;
  readonly loading: boolean;
  readonly compactHeader?: boolean;
  readonly onSelectTier: (tier: DifficultyTier) => void;
  readonly onSelectDiagonalTier: (tier: DiagonalTier) => void;
  readonly onStartDaily: () => void;
  readonly onSelectViewMode: (mode: 'game' | 'drill') => void;
  readonly onSelectVariant: (variant: SudokuVariant) => void;
  readonly onSelectDrillLevel: (level: DrillLevel) => void;
  readonly onNextDrill: () => void;
  readonly onPause: () => void;
  readonly onOpenStats: () => void;
  readonly onOpenSettings: () => void;
}

export function Header({
  game,
  activeVariant,
  activeTier,
  activeDiagonalTier,
  isDaily,
  isDrill,
  drillLevel,
  drill,
  drillStats,
  dailyDateKey,
  dailyCompleted,
  loading,
  compactHeader = false,
  onSelectTier,
  onSelectDiagonalTier,
  onStartDaily,
  onSelectViewMode,
  onSelectVariant,
  onSelectDrillLevel,
  onNextDrill,
  onPause,
  onOpenStats,
  onOpenSettings,
}: HeaderProps) {
  const isDiagonal = !isDrill && activeVariant === 'diagonal';
  const maxLevel = game ? TECHNIQUE_INFO[game.entry.maxTech].level : null;
  const puzzleTag = isDrill
    ? drill
      ? `道场 #${drill.puzzleIndex + 1} · ${drill.endgame.chain.depth}步链`
      : '生成残局中…'
    : game
      ? isDiagonal
        ? `X #${game.source.puzzleIndex + 1} · ${maxLevel === 99 ? 'G' : `L${maxLevel}`}`
        : game.source.kind === 'daily'
          ? `${formatDailyIssueTag(game.source.dateKey)} · ${TIER_LABELS[game.source.tier].shortZh}`
          : `#${game.source.puzzleIndex + 1} · ${maxLevel === 99 ? 'G' : `L${maxLevel}`}`
      : '加载中…';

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
          <div
            className={`${styles.modeSwitch} ${compactHeader ? styles.modeSwitchCompact : ''}`}
            role="group"
            aria-label="模式切换"
          >
            <button
              type="button"
              className={`${styles.modeSwitchBtn} ${!isDrill && activeVariant === 'classic' ? styles.modeSwitchBtnActive : ''}`}
              onClick={() => onSelectVariant('classic')}
              disabled={loading}
              aria-pressed={!isDrill && activeVariant === 'classic'}
              aria-label="标准数独"
              title="标准数独（保留当前盘面进度）"
            >
              标准
            </button>
            <button
              type="button"
              className={`${styles.modeSwitchBtn} ${!isDrill && activeVariant === 'diagonal' ? styles.modeSwitchBtnActive : ''}`}
              onClick={() => onSelectVariant('diagonal')}
              disabled={loading}
              aria-pressed={!isDrill && activeVariant === 'diagonal'}
              aria-label="对角线数独"
              title="对角线数独 Sudoku X（两条主对角线各含 1–9）"
            >
              对角线
            </button>
            <button
              type="button"
              className={`${styles.modeSwitchBtn} ${isDrill ? styles.modeSwitchBtnActive : ''}`}
              onClick={() => onSelectViewMode('drill')}
              disabled={loading}
              aria-pressed={isDrill}
              aria-label="双值格反证道场"
              title="双值格反证道场 · 残局短链刻意练习"
            >
              道场
            </button>
          </div>
        </div>

        <div className={styles.iconActions}>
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
            title="偏好设置（含主题色切换）"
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
      ) : isDiagonal ? (
        <div className={styles.tierRow}>
          <div className={`${styles.tierTabs} ${styles.tierTabs3}`} role="group" aria-label="对角线难度选择">
            {DIAGONAL_TIERS.map((tier) => {
              const active = activeDiagonalTier === tier;
              return (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.tierTab} ${active ? styles.tierTabActive : ''}`}
                  onClick={() => onSelectDiagonalTier(tier)}
                  disabled={loading}
                >
                  {TIER_LABELS[tier].zh}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className={styles.tierRow}>
          <div className={`${styles.tierTabs} ${styles.tierTabs5}`} role="group" aria-label="题库与难度选择">
            <button
              type="button"
              aria-pressed={!isDrill && isDaily}
              className={`${styles.tierTab} ${styles.dailyTab} ${!isDrill && isDaily ? styles.tierTabActive : ''}`}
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
              <span>每日</span>
              {dailyCompleted ? (
                <span className={styles.dailyCheck} aria-hidden="true">
                  <CheckIcon size={12} />
                </span>
              ) : null}
            </button>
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
              {drill.scratchMode ? '蓝色草稿中' : '破 1 格过关'}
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
              {game?.status === 'won' ? (
                <>
                  <span className={styles.timer} aria-label="已用时间">
                    {formatDuration(game.elapsedSec)}
                  </span>
                  <span className={styles.wonBadge} role="status">
                    <CheckIcon size={11} />
                    <span>已通关</span>
                  </span>
                </>
              ) : game?.isPaused ? (
                <span className={styles.pausedStatus} role="status" aria-label="游戏已暂停">
                  已暂停 · {formatDuration(game.elapsedSec)}
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.timerPauseBtn}
                  onClick={onPause}
                  disabled={!game || game.status !== 'playing'}
                  aria-label={`暂停游戏（已用时间 ${formatDuration(game?.elapsedSec ?? 0)}）`}
                  title="暂停游戏 / 打开对局菜单 (P)"
                >
                  <PauseIcon size={12} />
                  <span className={styles.timerValue}>{formatDuration(game?.elapsedSec ?? 0)}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
