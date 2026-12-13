import type { GameState, PlayerStats } from '../state/game-store.ts';
import { TIER_LABELS } from '../state/techniques.ts';
import { formatDuration } from '../utils/format.ts';
import { StarIcon } from './Icons.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import styles from './WinDialog.module.css';

export interface WinDialogProps {
  readonly open: boolean;
  readonly game: GameState | null;
  readonly stats: PlayerStats;
  readonly isNewBest: boolean;
  readonly onClose: () => void;
  readonly onNextPuzzle: () => void;
  readonly onOpenStats: () => void;
}

export function WinDialog({
  open,
  game,
  stats,
  isNewBest,
  onClose,
  onNextPuzzle,
  onOpenStats,
}: WinDialogProps) {
  if (!game) return null;

  const isDaily = game.source.kind === 'daily';
  const tierLabel = TIER_LABELS[game.source.tier].zh;
  const subtitle = isDaily
    ? `每日挑战 ${game.source.dateKey}（${tierLabel}）已完成`
    : `${tierLabel} #${game.source.puzzleIndex + 1} 通关成功`;

  return (
    <ModalDialog
      open={open}
      title="恭喜通关！"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onOpenStats}
          >
            查看统计
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            autoFocus
            onClick={() => {
              onClose();
              onNextPuzzle();
            }}
          >
            再来一局
          </button>
        </>
      }
    >
      <p className={styles.subtitle}>{subtitle}</p>
      {isNewBest ? (
        <div className={styles.bestBadge}>
          <StarIcon size={13} />
          <span>刷新本难度最快纪录！</span>
        </div>
      ) : null}

      <div className={styles.grid}>
        <div className={styles.card}>
          <span className={styles.val}>{formatDuration(game.elapsedSec)}</span>
          <span className={styles.lbl}>用时</span>
        </div>
        <div className={styles.card}>
          <span className={styles.val}>{game.mistakes}</span>
          <span className={styles.lbl}>错格</span>
        </div>
        <div className={styles.card}>
          <span className={styles.val}>{game.hintsUsed}</span>
          <span className={styles.lbl}>提示次数</span>
        </div>
      </div>

      {isDaily ? (
        <div className={styles.streakBox}>
          今日打卡已记录 · 当前连胜 <strong>{stats.daily.currentStreak}</strong> 天（历史最佳{' '}
          {stats.daily.bestStreak} 天）
        </div>
      ) : null}
    </ModalDialog>
  );
}
