import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { PackManifest } from '../../core/types.ts';
import type {
  ErrorCheckMode,
  GameSettings,
  InputMode,
  ResolvedTheme,
  ThemeMode,
} from '../state/game-store.ts';
import { ModalDialog } from './ModalDialog.tsx';
import styles from './SettingsDialog.module.css';

export interface ImportFeedback {
  readonly ok: boolean;
  readonly message: string;
}

export interface SettingsDialogProps {
  readonly open: boolean;
  readonly settings: GameSettings;
  readonly resolvedTheme: ResolvedTheme;
  readonly manifest: PackManifest | null;
  readonly appVersion: string;
  readonly canRestart: boolean;
  readonly onClose: () => void;
  readonly onChangeTheme: (theme: ThemeMode) => void;
  readonly onChangeErrorMode: (mode: ErrorCheckMode) => void;
  readonly onChangeInputMode: (mode: InputMode) => void;
  readonly onRestartGame: () => void;
  readonly onClearCache: () => void;
  readonly onExportProgress: () => void;
  readonly onImportProgress: (file: File) => Promise<ImportFeedback>;
}

const THEMES: readonly { readonly id: ThemeMode; readonly label: string }[] = [
  { id: 'auto', label: '自动' },
  { id: 'eyecare', label: '护眼' },
  { id: 'dark', label: '暗黑' },
  { id: 'light', label: '亮色' },
];

const RESOLVED_THEME_LABEL: Record<ResolvedTheme, string> = {
  eyecare: '护眼',
  dark: '暗黑',
  light: '亮色',
};

export function SettingsDialog({
  open,
  settings,
  resolvedTheme,
  manifest,
  appVersion,
  canRestart,
  onClose,
  onChangeTheme,
  onChangeErrorMode,
  onChangeInputMode,
  onRestartGame,
  onClearCache,
  onExportProgress,
  onImportProgress,
}: SettingsDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);

  useEffect(() => {
    if (!open) {
      setFeedback(null);
      setImporting(false);
    }
  }, [open]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so re-selecting the same file still fires onChange
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setFeedback(null);
    try {
      const result = await onImportProgress(file);
      setFeedback(result);
    } catch {
      setFeedback({ ok: false, message: '读取备份文件失败，请重试。' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <ModalDialog open={open} title="偏好设置" onClose={onClose}>
      <div className={styles.group}>
        <div className={styles.label}>外观主题</div>
        <div className={styles.segmented4} role="group" aria-label="外观主题">
          {THEMES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`${styles.segBtn} ${settings.theme === item.id ? styles.segActive : ''}`}
              aria-pressed={settings.theme === item.id}
              onClick={() => onChangeTheme(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className={styles.desc}>
          {settings.theme === 'auto'
            ? `跟随系统外观：浅色默认护眼暖纸，深色自动切换暗黑（当前：${RESOLVED_THEME_LABEL[resolvedTheme]}）。`
            : settings.theme === 'eyecare'
              ? '暖纸底色搭配墨绿强调，长时间推理更舒适。'
              : settings.theme === 'dark'
                ? '低眩光深蓝灰盘面，适合夜间或深色桌面使用。'
                : '高对比纯白盘面搭配经典蓝调。'}
        </p>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>纠错模式</div>
        <div className={styles.segmented2} role="group" aria-label="纠错模式">
          <button
            type="button"
            className={`${styles.segBtn} ${
              settings.errorMode === 'conflict' ? styles.segActive : ''
            }`}
            aria-pressed={settings.errorMode === 'conflict'}
            onClick={() => onChangeErrorMode('conflict')}
          >
            仅标规则冲突
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${
              settings.errorMode === 'solution' ? styles.segActive : ''
            }`}
            aria-pressed={settings.errorMode === 'solution'}
            onClick={() => onChangeErrorMode('solution')}
          >
            对照终盘即时判错
          </button>
        </div>
        <p className={styles.desc}>
          {settings.errorMode === 'conflict'
            ? '仅在同行、同列、同宫出现重复数字时标红，保留纯粹推理体验。'
            : '填入数字与唯一终盘不符时立即标红提示，并在顶部实时显示失误计数。'}
        </p>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>默认输入模式</div>
        <div className={styles.segmented2} role="group" aria-label="输入模式">
          <button
            type="button"
            className={`${styles.segBtn} ${
              settings.inputMode === 'cell-first' ? styles.segActive : ''
            }`}
            aria-pressed={settings.inputMode === 'cell-first'}
            onClick={() => onChangeInputMode('cell-first')}
          >
            先选格再填数
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${
              settings.inputMode === 'digit-first' ? styles.segActive : ''
            }`}
            aria-pressed={settings.inputMode === 'digit-first'}
            onClick={() => onChangeInputMode('digit-first')}
          >
            先锁数再连点
          </button>
        </div>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>键盘快捷键</div>
        <ul className={styles.shortcutList}>
          <li>
            <span>方向键</span>
            <span>移动选中格</span>
          </li>
          <li>
            <span>1–9 / Backspace</span>
            <span>填数或锁数 / 擦除</span>
          </li>
          <li>
            <span>N / M / P</span>
            <span>笔记 / 输入模式 / 暂停</span>
          </li>
          <li>
            <span>H / Shift+H / Enter</span>
            <span>提示一步 / 直达落子 / 应用</span>
          </li>
          <li>
            <span>Ctrl/Cmd + Z / Shift+Z</span>
            <span>撤销 / 重做</span>
          </li>
        </ul>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>进度备份与迁移</div>
        <div className={styles.actionRow}>
          <button
            type="button"
            className={styles.outlineBtn}
            onClick={onExportProgress}
          >
            导出进度 (JSON)
          </button>
          <button
            type="button"
            className={styles.outlineBtn}
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? '导入中…' : '导入进度 (JSON)'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className={styles.hiddenInput}
            aria-label="选择进度备份 JSON 文件"
            onChange={(e) => void handleFileChange(e)}
          />
        </div>
        {feedback ? (
          <p
            className={`${styles.feedback} ${feedback.ok ? styles.feedbackOk : styles.feedbackErr}`}
            role={feedback.ok ? 'status' : 'alert'}
          >
            {feedback.message}
          </p>
        ) : null}
        <p className={styles.desc}>
          导出偏好设置、通关统计与已做题号；导入时与当前记录无损合并，不影响正在进行的棋盘。
        </p>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>对局与离线题库</div>
        <div className={styles.actionRow}>
          <button
            type="button"
            className={styles.outlineBtn}
            disabled={!canRestart}
            onClick={() => {
              onRestartGame();
              onClose();
            }}
          >
            重玩当前局
          </button>
          <button type="button" className={styles.outlineBtn} onClick={onClearCache}>
            清理离线分片缓存
          </button>
        </div>
        {manifest ? (
          <p className={styles.desc}>
            离线题库 v{manifest.version} · 共 {manifest.totalPuzzles.toLocaleString('en-US')} 题（SHA-256 校验 · 本地离线缓存）
          </p>
        ) : null}
      </div>

      {appVersion ? (
        <footer className={styles.versionFooter} aria-label="版本信息">
          <span>17 Sudoku · 纯逻辑数独</span>
          <span className={styles.versionValue}>v{appVersion}</span>
        </footer>
      ) : null}
    </ModalDialog>
  );
}
