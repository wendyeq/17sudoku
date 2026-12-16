import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { PackManifest } from '../../core/types.ts';
import {
  resolveHapticsEnabled,
  resolveHintStyle,
  resolveSoundEnabled,
  type ErrorCheckMode,
  type GameSettings,
  type HintStyle,
  type InputMode,
  type ResolvedTheme,
  type ThemeMode,
} from '../state/board-state.ts';
import { copyTextToClipboard } from '../utils/clipboard.ts';
import { ModalDialog } from './ModalDialog.tsx';
import styles from './SettingsDialog.module.css';

export interface ImportFeedback {
  readonly ok: boolean;
  readonly message: string;
}

type TextTransferMode = 'paste' | 'copy-fallback' | null;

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
  readonly onChangeHintStyle: (style: HintStyle) => void;
  readonly onChangeSoundEnabled: (enabled: boolean) => void;
  readonly onChangeHapticsEnabled: (enabled: boolean) => void;
  readonly onRestartGame: () => void;
  readonly onClearCache: () => void;
  readonly onExportProgress: () => void;
  readonly onImportProgress: (file: File) => Promise<ImportFeedback>;
  readonly onGetProgressText: () => Promise<string> | string;
  readonly onImportProgressText: (text: string) => Promise<ImportFeedback>;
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
  onChangeHintStyle,
  onChangeSoundEnabled,
  onChangeHapticsEnabled,
  onRestartGame,
  onClearCache,
  onExportProgress,
  onImportProgress,
  onGetProgressText,
  onImportProgressText,
}: SettingsDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupGroupRef = useRef<HTMLDivElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);
  const [textMode, setTextMode] = useState<TextTransferMode>(null);
  const [pasteText, setPasteText] = useState('');
  const [copyFallbackText, setCopyFallbackText] = useState('');

  useEffect(() => {
    if (!open) {
      setFeedback(null);
      setImporting(false);
      setTextMode(null);
      setPasteText('');
      setCopyFallbackText('');
    }
  }, [open]);

  useEffect(() => {
    if (!textMode) return;
    const area = textAreaRef.current;
    if (!area) return;
    area.focus();
    if (textMode === 'copy-fallback') {
      area.select();
    }
  }, [textMode]);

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
      if (result.ok) {
        setTextMode(null);
        setPasteText('');
        setCopyFallbackText('');
      }
    } catch {
      setFeedback({ ok: false, message: '读取备份文件失败，请重试。' });
    } finally {
      setImporting(false);
    }
  };

  const handleCopyProgressText = async () => {
    const text = await onGetProgressText();
    const copied = await copyTextToClipboard(text, backupGroupRef.current);
    if (copied) {
      setTextMode(null);
      setPasteText('');
      setCopyFallbackText('');
      setFeedback({
        ok: true,
        message: '已复制进度文本，可直接切到另一端粘贴导入。',
      });
      return;
    }
    setCopyFallbackText(text);
    setTextMode('copy-fallback');
    setFeedback({
      ok: false,
      message: '自动复制受限，已在下方展开进度文本，请全选复制。',
    });
  };

  const handleTogglePasteMode = () => {
    if (textMode === 'paste') {
      setTextMode(null);
      return;
    }
    setCopyFallbackText('');
    setFeedback(null);
    setTextMode('paste');
  };

  const handleImportTextSubmit = async () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      setFeedback({ ok: false, message: '请先粘贴进度备份文本。' });
      return;
    }
    setImporting(true);
    setFeedback(null);
    try {
      const result = await onImportProgressText(trimmed);
      setFeedback(result);
      if (result.ok) {
        setPasteText('');
        setTextMode(null);
      }
    } catch {
      setFeedback({ ok: false, message: '导入进度文本失败，请重试。' });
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
        <div className={styles.label}>提示风格</div>
        <div className={styles.segmented2} role="group" aria-label="提示风格">
          <button
            type="button"
            className={`${styles.segBtn} ${
              resolveHintStyle(settings) === 'chain' ? styles.segActive : ''
            }`}
            aria-pressed={resolveHintStyle(settings) === 'chain'}
            onClick={() => onChangeHintStyle('chain')}
          >
            反证链优先
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${
              resolveHintStyle(settings) === 'classic' ? styles.segActive : ''
            }`}
            aria-pressed={resolveHintStyle(settings) === 'classic'}
            onClick={() => onChangeHintStyle('classic')}
          >
            传统 L1–L10
          </button>
        </div>
        <p className={styles.desc}>
          {resolveHintStyle(settings) === 'chain'
            ? '卡点时优先演示 ≤5 步双值格因果反证链，无需背 Wing/Fish；无短链时自动回退至 L1–L10。'
            : '按 L1–L10 经典数独技巧顺序逐步提示（含区块、数对、Wing 与剑鱼）。'}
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
        <div className={styles.label}>按键音效</div>
        <div className={styles.segmented2} role="group" aria-label="按键音效">
          <button
            type="button"
            className={`${styles.segBtn} ${
              resolveSoundEnabled(settings) ? styles.segActive : ''
            }`}
            aria-pressed={resolveSoundEnabled(settings)}
            onClick={() => onChangeSoundEnabled(true)}
          >
            开启
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${
              !resolveSoundEnabled(settings) ? styles.segActive : ''
            }`}
            aria-pressed={!resolveSoundEnabled(settings)}
            onClick={() => onChangeSoundEnabled(false)}
          >
            关闭
          </button>
        </div>
        <p className={styles.desc}>
          红白机 8-bit 芯片实时合成音效，覆盖选格、落子、笔记、纠错与过关胜利号角。
        </p>
      </div>

      <div className={styles.group}>
        <div className={styles.label}>触觉震动</div>
        <div className={styles.segmented2} role="group" aria-label="触觉震动">
          <button
            type="button"
            className={`${styles.segBtn} ${
              resolveHapticsEnabled(settings) ? styles.segActive : ''
            }`}
            aria-pressed={resolveHapticsEnabled(settings)}
            onClick={() => onChangeHapticsEnabled(true)}
          >
            开启
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${
              !resolveHapticsEnabled(settings) ? styles.segActive : ''
            }`}
            aria-pressed={!resolveHapticsEnabled(settings)}
            onClick={() => onChangeHapticsEnabled(false)}
          >
            关闭
          </button>
        </div>
        <p className={styles.desc}>
          移动触屏端落子、纠错与完成行列宫时提供轻震反馈，不支持的设备自动无感降级。
        </p>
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
            <span>N / M / B / P</span>
            <span>笔记 / 输入模式 / 双值格高亮 / 暂停</span>
          </li>
          <li>
            <span>H / Shift+H / Enter</span>
            <span>提示一步 / 直达落子 / 应用</span>
          </li>
          <li>
            <span>Ctrl/Cmd + Z / Shift+Z</span>
            <span>撤销 / 恢复</span>
          </li>
        </ul>
      </div>

      <div ref={backupGroupRef} className={styles.group}>
        <div className={styles.label}>进度备份与迁移</div>
        <div className={styles.actionGrid}>
          <button
            type="button"
            className={styles.outlineBtn}
            onClick={onExportProgress}
          >
            导出文件 (JSON)
          </button>
          <button
            type="button"
            className={styles.outlineBtn}
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? '导入中…' : '导入文件 (JSON)'}
          </button>
          <button
            type="button"
            className={styles.outlineBtn}
            disabled={importing}
            onClick={() => void handleCopyProgressText()}
          >
            复制进度文本
          </button>
          <button
            type="button"
            className={`${styles.outlineBtn} ${textMode === 'paste' ? styles.outlineBtnActive : ''}`}
            disabled={importing}
            aria-expanded={textMode === 'paste'}
            onClick={handleTogglePasteMode}
          >
            粘贴进度文本
          </button>
          {/* Omit `accept` intentionally: iOS WebKit UTI filtering greys out .json files in iCloud Drive; parseProgressBackup validates payload strictly. */}
          <input
            ref={fileInputRef}
            type="file"
            className={styles.hiddenInput}
            aria-label="选择进度备份 JSON 文件"
            onChange={(e) => void handleFileChange(e)}
          />
        </div>
        {textMode === 'paste' ? (
          <div className={styles.textTransferBox}>
            <textarea
              ref={textAreaRef}
              className={styles.textArea}
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="在此粘贴 17 Sudoku 进度 JSON 文本…"
              aria-label="粘贴进度备份 JSON 文本"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <div className={styles.actionRow}>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={importing || pasteText.trim().length === 0}
                onClick={() => void handleImportTextSubmit()}
              >
                {importing ? '导入中…' : '确认导入'}
              </button>
              <button
                type="button"
                className={styles.outlineBtn}
                disabled={importing}
                onClick={() => {
                  setPasteText('');
                  setTextMode(null);
                }}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}
        {textMode === 'copy-fallback' ? (
          <div className={styles.textTransferBox}>
            <textarea
              ref={textAreaRef}
              className={styles.textArea}
              rows={4}
              value={copyFallbackText}
              readOnly
              aria-label="导出进度备份 JSON 文本"
              spellCheck={false}
            />
            <div className={styles.actionRow}>
              <button
                type="button"
                className={styles.outlineBtn}
                onClick={() => {
                  const area = textAreaRef.current;
                  if (!area) return;
                  area.focus();
                  area.select();
                }}
              >
                全选文本
              </button>
              <button
                type="button"
                className={styles.outlineBtn}
                onClick={() => {
                  setCopyFallbackText('');
                  setTextMode(null);
                }}
              >
                收起
              </button>
            </div>
          </div>
        ) : null}
        {feedback ? (
          <p
            className={`${styles.feedback} ${feedback.ok ? styles.feedbackOk : styles.feedbackErr}`}
            role={feedback.ok ? 'status' : 'alert'}
          >
            {feedback.message}
          </p>
        ) : null}
        <p className={styles.desc}>
          导出偏好设置、通关统计与已做题号；导入时与当前记录无损合并，不影响正在进行的棋盘。iPhone 在 Safari 与桌面网页版之间迁移可直接复制/粘贴进度文本。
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
