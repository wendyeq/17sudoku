import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COL_OF, ROW_OF } from '../core/constants.ts';
import type {
  DiagonalManifest,
  DiagonalTier,
  DifficultyTier,
  Digit,
  DrillLevel,
  PackManifest,
  SudokuVariant,
} from '../core/types.ts';
import {
  buildDailyEntry,
  getLocalDateKey,
  selectDailyChallenge,
} from './packs/daily.ts';
import {
  clearPackCache,
  loadDiagonalManifest,
  loadDiagonalTierPack,
  loadManifest,
  loadTierPack,
} from './packs/loader.ts';
import { STARTER_EASY_PUZZLE } from './packs/starter-puzzle.ts';
import {
  DEFAULT_SETTINGS,
  applyActiveHint,
  applySolutionFallbackHint,
  arePlayerStatsEqual,
  areSettingsEqual,
  createCompletedGameState,
  createEmptyDiagonalPlayedMap,
  createEmptyPlayerStats,
  createEmptyTierStats,
  createGameStateWithSolution,
  dismissHint,
  eraseCell,
  mergePlayerStats,
  normalizePlayerStats,
  parseGameSettings,
  pickNextUnplayedIndex,
  pressDigit,
  recordGameWin,
  redo,
  resolveGameVariant,
  resolveHapticsEnabled,
  resolveHighlightBivalue,
  resolveHintStyle,
  resolveSoundEnabled,
  resolveTheme,
  restartGame,
  setActiveChainStep,
  setErrorMode,
  setInputMode,
  setPaused,
  setSelectedCell,
  stepActiveChainHint,
  tapCell,
  tickTimer,
  toggleAllNotes,
  toggleNotesMode,
  undo,
  type ActiveHint,
  type DiagonalPlayedMap,
  type ErrorCheckMode,
  type GameSettings,
  type GameState,
  type HintStyle,
  type InputMode,
  type PlayerStats,
  type ResolvedTheme,
  type ThemeMode,
} from './state/board-state.ts';
import {
  DRILL_LEVEL_META,
  createEmptyDrillStats,
  type DrillState,
  type DrillStats,
} from './state/drill-meta.ts';
import {
  KEY_PLAYED_V2,
  KEY_SETTINGS,
  KEY_SOLVED_V1,
  KEY_STATS,
  clearDailyGameState,
  loadActiveVariant,
  loadDailyGameState,
  loadDiagonalPlayedMap,
  loadDrillStats,
  loadGameState,
  loadPlayedProgress,
  loadSettings,
  loadSolvedProgress,
  loadStats,
  resetSolvedProgress,
  saveActiveVariant,
  saveDailyGameState,
  saveDiagonalPlayedMap,
  saveDrillStats,
  saveGameState,
  saveMergedStats,
  savePlayedProgress,
  saveSettings,
  saveSolvedProgress,
  saveStats,
} from './state/persistence.ts';
import {
  arePlayedProgressEqual,
  createEmptyPlayedProgress,
  decodePlayedProgress,
  mergePlayedProgress,
  type PlayedProgress,
} from './state/played-bitset.ts';
import {
  addSolvedClue17Index,
  areSolvedProgressEqual,
  createEmptySolvedProgress,
  decodeSolvedProgress,
  mergeSolvedProgress,
  type SolvedProgress,
} from './state/solved-bitset.ts';
import { getWebStorage } from './storage/adapter.ts';
import { Board, type BoardCellEffect } from './components/Board.tsx';
import { Header } from './components/Header.tsx';
import { StatsDialog } from './components/StatsDialog.tsx';
import { Keypad } from './components/Keypad.tsx';
import type { ImportFeedback } from './components/SettingsDialog.tsx';
import {
  detectDrillTransitionFeedback,
  detectGameTransitionFeedback,
  type GameTransitionFeedback,
} from './utils/cell-feedback.ts';
import { detectCompletedPulses } from './utils/completion-pulse.ts';
import { triggerHaptic } from './utils/haptics.ts';
import type { PauseTip } from './utils/pause-tips.ts';
import { playTactileSound, unlockTactileAudio } from './utils/tactile-audio.ts';
import type { WinContext, WinTier } from './utils/win-summary.ts';
import styles from './App.module.css';

type GameSolverModule = typeof import('./state/game-solver.ts');
type DrillStoreModule = typeof import('./state/drill-store.ts');
type BackupModule = typeof import('./state/backup.ts');
type PauseTipsModule = typeof import('./utils/pause-tips.ts');
type WinSummaryModule = typeof import('./utils/win-summary.ts');

const MAX_BACKUP_BYTES = 1024 * 1024;

let gameSolverPromise: Promise<GameSolverModule> | null = null;
const loadGameSolver = (): Promise<GameSolverModule> =>
  (gameSolverPromise ??= import('./state/game-solver.ts'));

let drillStorePromise: Promise<DrillStoreModule> | null = null;
const loadDrillStore = (): Promise<DrillStoreModule> =>
  (drillStorePromise ??= import('./state/drill-store.ts'));

let backupModulePromise: Promise<BackupModule> | null = null;
const loadBackupModule = (): Promise<BackupModule> =>
  (backupModulePromise ??= import('./state/backup.ts'));

let pauseTipsPromise: Promise<PauseTipsModule> | null = null;
const loadPauseTipsModule = (): Promise<PauseTipsModule> =>
  (pauseTipsPromise ??= import('./utils/pause-tips.ts'));

let winSummaryPromise: Promise<WinSummaryModule> | null = null;
const loadWinSummaryModule = (): Promise<WinSummaryModule> =>
  (winSummaryPromise ??= import('./utils/win-summary.ts'));

const LazyDrillControls = lazy(() =>
  import('./components/DrillControls.tsx').then((m) => ({ default: m.DrillControls })),
);
const LazyHintBanner = lazy(() =>
  import('./components/HintBanner.tsx').then((m) => ({ default: m.HintBanner })),
);
const LazySettingsDialog = lazy(() =>
  import('./components/SettingsDialog.tsx').then((m) => ({ default: m.SettingsDialog })),
);
const LazyWinConfetti = lazy(() =>
  import('./components/WinConfetti.tsx').then((m) => ({ default: m.WinConfetti })),
);
const LazyWinHonorOverlay = lazy(() =>
  import('./components/WinHonorOverlay.tsx').then((m) => ({ default: m.WinHonorOverlay })),
);
const LazyWinPanel = lazy(() =>
  import('./components/WinPanel.tsx').then((m) => ({ default: m.WinPanel })),
);

function sumTotalWins(stats: PlayerStats): number {
  return (
    stats.tiers.easy.completedCount +
    stats.tiers.medium.completedCount +
    stats.tiers.hard.completedCount +
    stats.tiers.clue17.completedCount
  );
}

const TIMER_SAVE_INTERVAL_SEC = 8;
const HONOR_OVERLAY_DELAY_MS = 540;
const EMPTY_PULSE_CELLS: ReadonlyMap<number, number> = new Map();
const EMPTY_WIN_CONTEXT: WinContext = {
  isNewBest: false,
  previousBestSec: null,
  previousAvgSec: null,
  originCell: null,
  previousStreak: 0,
  isFirstDailyWinToday: false,
  isFirstClue17Win: false,
  previousTotalWins: 0,
};

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

type OpenDialog = null | 'stats' | 'settings';
type ViewMode = 'game' | 'drill';

function isApplicableHint(hint: ActiveHint | null): boolean {
  if (!hint) return false;
  return (
    (hint.mode === 'step' && hint.result.status === 'step') ||
    (hint.mode === 'placement' && hint.result.status === 'placement') ||
    hint.mode === 'chain'
  );
}

function drillToBoardGame(drill: DrillState): GameState {
  return {
    source: {
      kind: 'pack',
      tier: DRILL_LEVEL_META[drill.level].packTier,
      puzzleIndex: drill.puzzleIndex,
    },
    entry: {
      puzzle: drill.endgame.sourcePuzzle,
      maxTech: 'XYW',
      score: 0,
      flag: 'L',
    },
    puzzle: drill.endgame.grid,
    solution: drill.endgame.solution,
    grid: drill.grid,
    notes: drill.notes,
    hintCandidates: null,
    selectedCell: drill.selectedCell,
    activeDigit: drill.activeDigit,
    inputMode: drill.inputMode,
    notesMode: drill.notesMode,
    errorMode: 'conflict',
    status: drill.status === 'solved' ? 'won' : 'playing',
    isPaused: false,
    elapsedSec: 0,
    mistakes: 0,
    hintsUsed: 0,
    undoStack: [],
    redoStack: [],
    activeHint: null,
    statsRecorded: false,
    startedAt: 0,
  };
}

function isOnlyElapsedSecChange(prev: GameState | null, next: GameState): boolean {
  if (!prev) return false;
  return (
    prev.elapsedSec !== next.elapsedSec &&
    prev.source === next.source &&
    prev.entry === next.entry &&
    prev.grid === next.grid &&
    prev.notes === next.notes &&
    prev.hintCandidates === next.hintCandidates &&
    prev.selectedCell === next.selectedCell &&
    prev.activeDigit === next.activeDigit &&
    prev.inputMode === next.inputMode &&
    prev.notesMode === next.notesMode &&
    prev.errorMode === next.errorMode &&
    prev.status === next.status &&
    prev.isPaused === next.isPaused &&
    prev.mistakes === next.mistakes &&
    prev.hintsUsed === next.hintsUsed &&
    prev.undoStack === next.undoStack &&
    prev.redoStack === next.redoStack &&
    prev.activeHint === next.activeHint &&
    prev.statsRecorded === next.statsRecorded &&
    prev.startedAt === next.startedAt
  );
}

const THEME_BG_COLOR: Record<ResolvedTheme, string> = {
  eyecare: '#ede8d9',
  dark: '#0f141d',
  light: '#f5f5f2',
};

function applyThemeToDocument(theme: ThemeMode): void {
  const root = document.documentElement;
  if (theme === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.dataset.theme = theme;
  }
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute(
      'content',
      theme === 'auto' ? 'light dark' : theme === 'dark' ? 'dark' : 'light',
    );
  }
  const lightThemeMeta = document.querySelector('meta[name="theme-color"][data-scheme="light"]');
  const darkThemeMeta = document.querySelector('meta[name="theme-color"][data-scheme="dark"]');
  if (theme === 'auto') {
    lightThemeMeta?.setAttribute('content', THEME_BG_COLOR.eyecare);
    darkThemeMeta?.setAttribute('content', THEME_BG_COLOR.dark);
  } else {
    const color = THEME_BG_COLOR[theme];
    lightThemeMeta?.setAttribute('content', color);
    darkThemeMeta?.setAttribute('content', color);
  }
}

export interface AppProps {
  readonly compactHeader?: boolean;
  readonly appVersion?: string;
}

const DEFAULT_APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

export function App({ compactHeader = false, appVersion = DEFAULT_APP_VERSION }: AppProps) {
  const storage = getWebStorage().stateStorage;
  const todayDateKey = getLocalDateKey();

  const [manifest, setManifest] = useState<PackManifest | null>(null);
  const [diagonalManifest, setDiagonalManifest] = useState<DiagonalManifest | null>(null);
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark);
  const [stats, setStats] = useState<PlayerStats>(createEmptyPlayerStats);
  const [playedProgress, setPlayedProgress] = useState<PlayedProgress>(createEmptyPlayedProgress);
  const [diagonalPlayed, setDiagonalPlayed] = useState<DiagonalPlayedMap>(
    createEmptyDiagonalPlayedMap,
  );
  const [solvedProgress, setSolvedProgress] = useState<SolvedProgress>(createEmptySolvedProgress);
  const [game, setGame] = useState<GameState | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('game');
  const [activeVariant, setActiveVariant] = useState<SudokuVariant>('classic');
  const [activeDiagonalTier, setActiveDiagonalTier] = useState<DiagonalTier>('easy');
  const [drillLevel, setDrillLevel] = useState<DrillLevel>('short');
  const [drill, setDrill] = useState<DrillState | null>(null);
  const [drillStats, setDrillStats] = useState<DrillStats>(() =>
    createEmptyDrillStats(todayDateKey),
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
  const [winContext, setWinContext] = useState<WinContext>(EMPTY_WIN_CONTEXT);
  const [winTier, setWinTier] = useState<WinTier>('highlight');
  const [freshWin, setFreshWin] = useState<boolean>(false);
  const [showHonorOverlay, setShowHonorOverlay] = useState<boolean>(false);
  const [confettiBurstKey, setConfettiBurstKey] = useState<number>(0);
  const [pulseState, setPulseState] = useState<{
    readonly seq: number;
    readonly cells: ReadonlyMap<number, number>;
  }>({ seq: 0, cells: EMPTY_PULSE_CELLS });
  const [cellEffect, setCellEffect] = useState<BoardCellEffect | null>(null);
  const [drillCellEffect, setDrillCellEffect] = useState<BoardCellEffect | null>(null);
  const [pauseTip, setPauseTip] = useState<PauseTip | null>(null);

  const hydratedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const drillStoreRef = useRef<DrillStoreModule | null>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const supportsPopover =
    typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
  const honorTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const cellEffectTimerRef = useRef<number | null>(null);
  const cellEffectSeqRef = useRef(0);
  const drillCellEffectTimerRef = useRef<number | null>(null);
  const drillCellEffectSeqRef = useRef(0);
  const placeComboRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const lastFeedbackGameRef = useRef<GameState | null>(null);
  const lastFeedbackDrillRef = useRef<DrillState | null>(null);
  const prevDrillForEffectsRef = useRef<DrillState | null>(null);
  const pulsedUnitsRef = useRef<Set<string>>(new Set());
  const prevGameForEffectsRef = useRef<GameState | null>(null);
  const lastPauseTipIdRef = useRef<string | null>(null);
  const prevGameStatusRef = useRef<GameState['status'] | null>(null);
  const gameRef = useRef<GameState | null>(game);
  gameRef.current = game;
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const activeVariantRef = useRef<SudokuVariant>(activeVariant);
  activeVariantRef.current = activeVariant;
  const activeDiagonalTierRef = useRef<DiagonalTier>(activeDiagonalTier);
  activeDiagonalTierRef.current = activeDiagonalTier;
  const diagonalManifestRef = useRef<DiagonalManifest | null>(diagonalManifest);
  diagonalManifestRef.current = diagonalManifest;
  const diagonalPlayedRef = useRef<DiagonalPlayedMap>(diagonalPlayed);
  diagonalPlayedRef.current = diagonalPlayed;
  const drillRef = useRef<DrillState | null>(drill);
  drillRef.current = drill;
  const drillLevelRef = useRef<DrillLevel>(drillLevel);
  drillLevelRef.current = drillLevel;
  const drillStatsRef = useRef<DrillStats>(drillStats);
  drillStatsRef.current = drillStats;
  const drillNextCursorRef = useRef<number | null>(null);
  const drillLoadSeqRef = useRef(0);
  const lastSavedGameRef = useRef<GameState | null>(null);
  const lastPersistedSettingsRef = useRef<GameSettings | null>(null);
  const statsRef = useRef<PlayerStats>(stats);
  statsRef.current = stats;
  const playedProgressRef = useRef<PlayedProgress>(playedProgress);
  playedProgressRef.current = playedProgress;
  const solvedProgressRef = useRef<SolvedProgress>(solvedProgress);
  solvedProgressRef.current = solvedProgress;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const manifestRef = useRef(manifest);
  manifestRef.current = manifest;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  const clearHonorTimer = useCallback(() => {
    if (honorTimerRef.current !== null) {
      window.clearTimeout(honorTimerRef.current);
      honorTimerRef.current = null;
    }
  }, []);

  const clearPulseState = useCallback(() => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
    if (cellEffectTimerRef.current !== null) {
      window.clearTimeout(cellEffectTimerRef.current);
      cellEffectTimerRef.current = null;
    }
    pulsedUnitsRef.current.clear();
    placeComboRef.current = { count: 0, lastAt: 0 };
    setCellEffect(null);
    setPulseState((cur) => (cur.cells.size > 0 ? { ...cur, cells: EMPTY_PULSE_CELLS } : cur));
  }, []);

  const playFeedbackCues = useCallback((feedback: GameTransitionFeedback) => {
    const soundEnabled = resolveSoundEnabled(settingsRef.current);
    const hapticsEnabled = resolveHapticsEnabled(settingsRef.current);

    let comboStep: number | undefined;
    if (feedback.isValidPlacement) {
      const now = Date.now();
      if (now - placeComboRef.current.lastAt <= 1800) {
        placeComboRef.current.count += 1;
      } else {
        placeComboRef.current.count = 0;
      }
      placeComboRef.current.lastAt = now;
      comboStep = placeComboRef.current.count;
    } else if (feedback.soundCue === 'error' || feedback.soundCue === 'win') {
      placeComboRef.current = { count: 0, lastAt: 0 };
    }

    if (feedback.soundCue) {
      playTactileSound(feedback.soundCue, soundEnabled, { comboStep });
    }
    if (feedback.haptic) {
      triggerHaptic(feedback.haptic, hapticsEnabled);
    }
  }, []);

  const emitTransitionAudioHaptic = useCallback(
    (prev: GameState, next: GameState, hasUnitCompletion: boolean) => {
      playFeedbackCues(detectGameTransitionFeedback(prev, next, hasUnitCompletion));
    },
    [playFeedbackCues],
  );

  const updateGameWithFeedback = useCallback(
    (updater: (prev: GameState) => GameState) => {
      const prev = gameRef.current;
      if (!prev) return;
      const next = updater(prev);
      if (next === prev) return;

      unlockTactileAudio(resolveSoundEnabled(settingsRef.current));
      const pulse = detectCompletedPulses(prev, next, pulsedUnitsRef.current, {
        includeDigitInConflict: true,
      });
      emitTransitionAudioHaptic(prev, next, pulse.completedKeys.length > 0);
      lastFeedbackGameRef.current = next;
      gameRef.current = next;
      setGame(next);
    },
    [emitTransitionAudioHaptic],
  );

  const updateDrillWithFeedback = useCallback(
    (updater: (prev: DrillState, mod: DrillStoreModule) => DrillState) => {
      const prev = drillRef.current;
      const mod = drillStoreRef.current;
      if (!prev || !mod) return;
      const next = updater(prev, mod);
      if (next === prev) return;

      unlockTactileAudio(resolveSoundEnabled(settingsRef.current));
      playFeedbackCues(detectDrillTransitionFeedback(prev, next));
      lastFeedbackDrillRef.current = next;
      drillRef.current = next;
      setDrill(next);
    },
    [playFeedbackCues],
  );

  const resetWinCeremony = useCallback(() => {
    clearHonorTimer();
    clearPulseState();
    setFreshWin(false);
    setShowHonorOverlay(false);
    setConfettiBurstKey(0);
    setWinContext(EMPTY_WIN_CONTEXT);
    setWinTier('highlight');
  }, [clearHonorTimer, clearPulseState]);

  const triggerWinCeremony = useCallback(
    (ctx: WinContext, tier: WinTier = 'highlight') => {
      clearHonorTimer();
      setWinContext(ctx);
      setWinTier(tier);
      setFreshWin(true);
      setConfettiBurstKey((k) => k + 1);
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        setShowHonorOverlay(true);
      } else {
        setShowHonorOverlay(false);
        honorTimerRef.current = window.setTimeout(() => {
          honorTimerRef.current = null;
          setShowHonorOverlay(true);
        }, HONOR_OVERLAY_DELAY_MS);
      }
    },
    [clearHonorTimer],
  );

  useEffect(() => {
    const onFirstGesture = () => {
      unlockTactileAudio(resolveSoundEnabled(settingsRef.current));
    };
    window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('touchend', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture, { capture: true });
      window.removeEventListener('touchend', onFirstGesture, { capture: true });
      window.removeEventListener('keydown', onFirstGesture, { capture: true });
    };
  }, []);

  useEffect(() => {
    return () => {
      clearHonorTimer();
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      if (cellEffectTimerRef.current !== null) {
        window.clearTimeout(cellEffectTimerRef.current);
        cellEffectTimerRef.current = null;
      }
      if (drillCellEffectTimerRef.current !== null) {
        window.clearTimeout(drillCellEffectTimerRef.current);
        drillCellEffectTimerRef.current = null;
      }
    };
  }, [clearHonorTimer]);

  // Detect drill-mode cell micro-animations and fallback audio/haptics (e.g. keyboard shortcuts)
  useEffect(() => {
    const prev = prevDrillForEffectsRef.current;
    prevDrillForEffectsRef.current = drill;
    if (!drill || !prev) return;

    const feedback = detectDrillTransitionFeedback(prev, drill);
    if (feedback.cellEffect) {
      const nextSeq = ++drillCellEffectSeqRef.current;
      setDrillCellEffect({
        seq: nextSeq,
        cell: feedback.cellEffect.cell,
        kind: feedback.cellEffect.kind,
      });
      if (drillCellEffectTimerRef.current !== null) {
        window.clearTimeout(drillCellEffectTimerRef.current);
      }
      drillCellEffectTimerRef.current = window.setTimeout(() => {
        drillCellEffectTimerRef.current = null;
        setDrillCellEffect((cur) => (cur && cur.seq === nextSeq ? null : cur));
      }, 240);
    }

    if (lastFeedbackDrillRef.current !== drill) {
      playFeedbackCues(feedback);
    }
  }, [drill, playFeedbackCues]);

  // Detect mid-game row/col/box/digit completion pulses, cell micro-animations, and pause-overlay transitions
  useEffect(() => {
    const prev = prevGameForEffectsRef.current;
    prevGameForEffectsRef.current = game;

    if (!game) return;

    if (game.isPaused && !prev?.isPaused) {
      void loadPauseTipsModule().then(({ pickNextPauseTip }) => {
        const nextTip = pickNextPauseTip(lastPauseTipIdRef.current);
        lastPauseTipIdRef.current = nextTip.id;
        setPauseTip(nextTip);
      });
    }

    if (!prev || !hydratedRef.current) return;

    const pulse = detectCompletedPulses(prev, game, pulsedUnitsRef.current, {
      includeDigitInConflict: true,
    });
    const hasUnitCompletion = pulse.completedKeys.length > 0;

    if (hasUnitCompletion) {
      for (const key of pulse.completedKeys) {
        pulsedUnitsRef.current.add(key);
      }
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      setPulseState((cur) => ({ seq: cur.seq + 1, cells: pulse.cellDelaysMs }));
      const maxDelay = Math.max(0, ...pulse.cellDelaysMs.values());
      pulseTimerRef.current = window.setTimeout(() => {
        pulseTimerRef.current = null;
        setPulseState((cur) => (cur.cells.size > 0 ? { ...cur, cells: EMPTY_PULSE_CELLS } : cur));
      }, maxDelay + 360);
    }

    const feedback = detectGameTransitionFeedback(prev, game, hasUnitCompletion);
    if (feedback.cellEffect) {
      const nextSeq = ++cellEffectSeqRef.current;
      setCellEffect({
        seq: nextSeq,
        cell: feedback.cellEffect.cell,
        kind: feedback.cellEffect.kind,
      });
      if (cellEffectTimerRef.current !== null) {
        window.clearTimeout(cellEffectTimerRef.current);
      }
      cellEffectTimerRef.current = window.setTimeout(() => {
        cellEffectTimerRef.current = null;
        setCellEffect((cur) => (cur && cur.seq === nextSeq ? null : cur));
      }, 240);
    }

    if (lastFeedbackGameRef.current !== game) {
      emitTransitionAudioHaptic(prev, game, hasUnitCompletion);
    }
  }, [game, emitTransitionAudioHaptic]);

  useEffect(() => {
    if (!toastMsg) return;
    const id = window.setTimeout(() => setToastMsg(null), 2400);
    return () => window.clearTimeout(id);
  }, [toastMsg]);

  useEffect(() => {
    if (!toastMsg || !supportsPopover) return;
    const el = toastRef.current;
    if (!el) return;
    try {
      if (el.matches(':popover-open')) {
        el.hidePopover();
      }
      el.showPopover();
    } catch {
      // Ignore if popover API rejects in restricted environments
    }
  }, [toastMsg, supportsPopover]);

  const startDiagonalGame = useCallback(
    async (
      tier: DiagonalTier,
      overrideManifest?: DiagonalManifest | null,
      overrideSettings?: GameSettings,
      overridePlayed?: DiagonalPlayedMap,
      excludeIndex?: number,
    ) => {
      const currentBeforeSwitch = gameRef.current;
      if (currentBeforeSwitch && resolveGameVariant(currentBeforeSwitch) === 'classic') {
        void saveGameState(storage, currentBeforeSwitch);
      }

      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const mf = overrideManifest ?? diagonalManifestRef.current ?? (await loadDiagonalManifest());
        if (seq !== loadSeqRef.current) return;
        if (mf !== diagonalManifestRef.current) {
          diagonalManifestRef.current = mf;
          setDiagonalManifest(mf);
        }

        const [pack, { createGameState }] = await Promise.all([
          loadDiagonalTierPack(tier, mf),
          loadGameSolver(),
        ]);
        if (seq !== loadSeqRef.current) return;

        const curPlayed = overridePlayed ?? diagonalPlayedRef.current;
        const { index, nextPlayed } = pickNextUnplayedIndex(
          pack.entries.length,
          curPlayed[tier],
          excludeIndex,
        );
        const nextPlayedMap: DiagonalPlayedMap = {
          ...curPlayed,
          [tier]: nextPlayed,
        };
        diagonalPlayedRef.current = nextPlayedMap;
        setDiagonalPlayed(nextPlayedMap);
        void saveDiagonalPlayedMap(storage, nextPlayedMap);

        const entry = pack.entries[index]!;
        const activeSettings = overrideSettings ?? settingsRef.current;
        const nextGame = createGameState(
          entry,
          { kind: 'pack', tier, puzzleIndex: index },
          { variant: 'diagonal', settings: activeSettings },
        );
        prevGameStatusRef.current = nextGame.status;
        setActiveVariant('diagonal');
        setActiveDiagonalTier(tier);
        void saveActiveVariant(storage, 'diagonal');
        resetWinCeremony();
        setGame(nextGame);
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setLoadError({
            message: (err as Error).message || '对角线题库加载失败',
            retry: () =>
              startDiagonalGame(tier, overrideManifest, overrideSettings, overridePlayed, excludeIndex),
          });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [storage, resetWinCeremony],
  );

  const startTierGame = useCallback(
    async (
      tier: DifficultyTier,
      overrideManifest?: PackManifest | null,
      overrideSettings?: GameSettings,
      overridePlayed?: PlayedProgress,
      excludeIndex?: number,
    ) => {
      const currentBeforeSwitch = gameRef.current;
      if (currentBeforeSwitch) {
        if (resolveGameVariant(currentBeforeSwitch) === 'diagonal') {
          void saveGameState(storage, currentBeforeSwitch);
        } else if (currentBeforeSwitch.source.kind === 'daily') {
          void saveDailyGameState(storage, currentBeforeSwitch);
        }
      }

      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const mf = overrideManifest ?? (await loadManifest());
        if (seq !== loadSeqRef.current) return;
        if (mf !== manifestRef.current) {
          manifestRef.current = mf;
          setManifest(mf);
        }

        const [pack, { createGameState }] = await Promise.all([
          loadTierPack(tier, mf),
          loadGameSolver(),
        ]);
        if (seq !== loadSeqRef.current) return;

        const curPlayed = overridePlayed ?? playedProgressRef.current;
        const { index, nextPlayed, wrapped } = pickNextUnplayedIndex(
          pack.entries.length,
          curPlayed.indices[tier],
          excludeIndex,
        );
        const nextProgress: PlayedProgress = {
          indices: {
            ...curPlayed.indices,
            [tier]: nextPlayed,
          },
          cycles: {
            ...curPlayed.cycles,
            [tier]: curPlayed.cycles[tier] + (wrapped ? 1 : 0),
          },
        };
        const optimisticProgress = mergePlayedProgress(playedProgressRef.current, nextProgress);
        playedProgressRef.current = optimisticProgress;
        setPlayedProgress(optimisticProgress);
        const savedProgress = await savePlayedProgress(storage, optimisticProgress);
        if (seq !== loadSeqRef.current) return;
        const reconciledProgress = mergePlayedProgress(playedProgressRef.current, savedProgress);
        playedProgressRef.current = reconciledProgress;
        setPlayedProgress(reconciledProgress);

        const entry = pack.entries[index]!;
        const activeSettings = overrideSettings ?? settingsRef.current;
        const nextGame = createGameState(
          entry,
          { kind: 'pack', tier, puzzleIndex: index },
          { variant: 'classic', settings: activeSettings },
        );
        setActiveVariant('classic');
        void saveActiveVariant(storage, 'classic');
        resetWinCeremony();
        setGame(nextGame);
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setLoadError({
            message: (err as Error).message || '题库加载失败',
            retry: () =>
              startTierGame(tier, overrideManifest, overrideSettings, overridePlayed, excludeIndex),
          });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [storage, resetWinCeremony],
  );

  const startDailyGame = useCallback(async () => {
    const dateKey = getLocalDateKey();
    const current = gameRef.current;
    if (
      current &&
      resolveGameVariant(current) === 'classic' &&
      current.source.kind === 'daily' &&
      current.source.dateKey === dateKey
    ) {
      return;
    }
    if (current && resolveGameVariant(current) === 'diagonal') {
      void saveGameState(storage, current);
    }

    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const savedDaily = await loadDailyGameState(storage, dateKey);
      if (seq !== loadSeqRef.current) return;

      const activeSettings = settingsRef.current;
      if (savedDaily) {
        let synced = setErrorMode(
          setInputMode(savedDaily, activeSettings.inputMode),
          activeSettings.errorMode,
        );
        if (
          synced.status === 'won' &&
          (synced.selectedCell !== null || synced.activeDigit !== null)
        ) {
          synced = { ...synced, selectedCell: null, activeDigit: null };
        }
        prevGameStatusRef.current = synced.status;
        setActiveVariant('classic');
        void saveActiveVariant(storage, 'classic');
        resetWinCeremony();
        setGame(synced);
        if (synced.status === 'won') {
          const curStats = statsRef.current;
          void loadWinSummaryModule().then(({ buildWinSummary }) => {
            if (seq === loadSeqRef.current) {
              setWinTier(buildWinSummary(synced, curStats, EMPTY_WIN_CONTEXT).tier);
            }
          });
        }
        return;
      }

      const mf = await loadManifest();
      if (seq !== loadSeqRef.current) return;
      if (mf !== manifestRef.current) {
        manifestRef.current = mf;
        setManifest(mf);
      }

      const selection = selectDailyChallenge(dateKey, mf);
      const [pack, { createGameState }] = await Promise.all([
        loadTierPack(selection.tier, mf),
        loadGameSolver(),
      ]);
      if (seq !== loadSeqRef.current) return;

      const baseEntry = pack.entries[selection.puzzleIndex]!;
      const dailyEntry = buildDailyEntry(baseEntry, selection.transformSeed);

      const freshDaily = createGameState(
        dailyEntry,
        {
          kind: 'daily',
          tier: selection.tier,
          puzzleIndex: selection.puzzleIndex,
          dateKey,
        },
        { settings: activeSettings },
      );
      const alreadyCompletedToday = statsRef.current.daily.completedDates.includes(dateKey);
      const nextGame = alreadyCompletedToday ? createCompletedGameState(freshDaily) : freshDaily;
      prevGameStatusRef.current = nextGame.status;
      setActiveVariant('classic');
      void saveActiveVariant(storage, 'classic');
      resetWinCeremony();
      setGame(nextGame);
      if (nextGame.status === 'won') {
        const curStats = statsRef.current;
        void loadWinSummaryModule().then(({ buildWinSummary }) => {
          if (seq === loadSeqRef.current) {
            setWinTier(buildWinSummary(nextGame, curStats, EMPTY_WIN_CONTEXT).tier);
          }
        });
      }
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setLoadError({
          message: (err as Error).message || '每日挑战加载失败',
          retry: startDailyGame,
        });
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [storage, resetWinCeremony]);

  const loadDrillEndgame = useCallback(
    async (level: DrillLevel, advanceCursor = false) => {
      const seq = ++drillLoadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const mf = manifestRef.current ?? (await loadManifest());
        if (seq !== drillLoadSeqRef.current) return;
        if (mf !== manifestRef.current) {
          manifestRef.current = mf;
          setManifest(mf);
        }

        const packTier = DRILL_LEVEL_META[level].packTier;
        const [pack, drillMod] = await Promise.all([
          loadTierPack(packTier, mf),
          loadDrillStore(),
        ]);
        if (seq !== drillLoadSeqRef.current) return;
        drillStoreRef.current = drillMod;

        const storedCursor = drillStatsRef.current.cursors[level] ?? 0;
        const startCursor = advanceCursor
          ? (drillNextCursorRef.current ?? storedCursor + 1)
          : storedCursor;
        const picked = drillMod.pickNextDrillEndgame(pack.entries, level, startCursor);
        if (!picked) {
          throw new Error('未能从当前题库抽取符合条件的双值格残局');
        }

        drillNextCursorRef.current = picked.nextCursor;
        const nextDrill = drillMod.createDrillState(
          picked.endgame,
          level,
          picked.puzzleIndex,
          settingsRef.current.inputMode,
        );
        drillRef.current = nextDrill;
        setDrillLevel(level);
        setDrill(nextDrill);
        setViewMode('drill');
      } catch (err) {
        if (seq === drillLoadSeqRef.current) {
          setLoadError({
            message: (err as Error).message || '残局加载失败',
            retry: () => loadDrillEndgame(level, advanceCursor),
          });
        }
      } finally {
        if (seq === drillLoadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  // Persist drill stats when a drill endgame is solved
  useEffect(() => {
    if (!drill || drill.status !== 'solved' || drill.statsRecorded) return;
    const drillMod = drillStoreRef.current;
    if (!drillMod) return;
    const nextStats = drillMod.recordDrillSolve(
      drillStatsRef.current,
      drill,
      drillNextCursorRef.current ?? drill.puzzleIndex + 1,
      getLocalDateKey(),
    );
    drillStatsRef.current = nextStats;
    setDrillStats(nextStats);
    void saveDrillStats(storage, nextStats);
    const marked: DrillState = { ...drill, statsRecorded: true };
    drillRef.current = marked;
    setDrill(marked);
  }, [drill, storage]);

  // Initial hydration on mount: render savedGame or embedded starter puzzle with 0ms network wait
  useEffect(() => {
    let cancelled = false;
    async function init() {
      hydratedRef.current = false;
      setLoading(true);
      setLoadError(null);
      try {
        const [
          loadedSettings,
          loadedStats,
          loadedPlayed,
          loadedDiagonalPlayed,
          loadedSolved,
          loadedActiveVariant,
          savedClassicGame,
          savedDiagonalGame,
          loadedDrillStats,
        ] = await Promise.all([
          loadSettings(storage),
          loadStats(storage, getLocalDateKey()),
          loadPlayedProgress(storage),
          loadDiagonalPlayedMap(storage),
          loadSolvedProgress(storage),
          loadActiveVariant(storage),
          loadGameState(storage, 'classic'),
          loadGameState(storage, 'diagonal'),
          loadDrillStats(storage, getLocalDateKey()),
        ]);
        if (cancelled) return;

        const savedGame =
          loadedActiveVariant === 'diagonal' && savedDiagonalGame
            ? savedDiagonalGame
            : savedClassicGame;
        const resolvedInitialVariant: SudokuVariant =
          savedGame && resolveGameVariant(savedGame) === 'diagonal' ? 'diagonal' : 'classic';
        if (resolvedInitialVariant === 'diagonal' && savedGame) {
          const t = savedGame.source.tier;
          setActiveVariant('diagonal');
          setActiveDiagonalTier(t === 'medium' || t === 'hard' ? t : 'easy');
        }

        const mergedPlayed = mergePlayedProgress(playedProgressRef.current, loadedPlayed);
        const mergedSolved = mergeSolvedProgress(solvedProgressRef.current, loadedSolved);
        const mergedStats = mergePlayerStats(statsRef.current, loadedStats, getLocalDateKey());
        lastPersistedSettingsRef.current = loadedSettings;
        setSettings(loadedSettings);
        applyThemeToDocument(loadedSettings.theme);
        setStats(mergedStats);
        setPlayedProgress(mergedPlayed);
        setDiagonalPlayed(loadedDiagonalPlayed);
        setSolvedProgress(mergedSolved);
        setDrillStats(loadedDrillStats);
        settingsRef.current = loadedSettings;
        statsRef.current = mergedStats;
        playedProgressRef.current = mergedPlayed;
        diagonalPlayedRef.current = loadedDiagonalPlayed;
        solvedProgressRef.current = mergedSolved;
        drillStatsRef.current = loadedDrillStats;

        if (savedGame) {
          let synced = setErrorMode(
            setInputMode(savedGame, loadedSettings.inputMode),
            loadedSettings.errorMode,
          );
          if (
            synced.status === 'won' &&
            (synced.selectedCell !== null || synced.activeDigit !== null)
          ) {
            synced = { ...synced, selectedCell: null, activeDigit: null };
          }
          setGame(synced);
          setLoading(false);
          hydratedRef.current = true;
          if (synced.status === 'won') {
            void loadWinSummaryModule().then(({ buildWinSummary }) => {
              if (!cancelled) {
                setWinTier(buildWinSummary(synced, mergedStats, EMPTY_WIN_CONTEXT).tier);
              }
            });
          }
        } else {
          const starterGame = createGameStateWithSolution(
            STARTER_EASY_PUZZLE.entry,
            {
              kind: 'pack',
              tier: STARTER_EASY_PUZZLE.tier,
              puzzleIndex: STARTER_EASY_PUZZLE.puzzleIndex,
            },
            STARTER_EASY_PUZZLE.solution,
            { settings: loadedSettings },
          );
          const nextPlayed = mergePlayedProgress(mergedPlayed, {
            indices: {
              ...mergedPlayed.indices,
              easy: [...mergedPlayed.indices.easy, STARTER_EASY_PUZZLE.puzzleIndex],
            },
            cycles: mergedPlayed.cycles,
          });
          playedProgressRef.current = nextPlayed;
          setPlayedProgress(nextPlayed);
          void savePlayedProgress(storage, nextPlayed).catch(() => {});
          setGame(starterGame);
          setLoading(false);
          hydratedRef.current = true;
        }

        // Refresh pack manifest (and warm easy pack cache for new users) in background
        void loadManifest()
          .then((mf) => {
            if (cancelled) return;
            setManifest(mf);
            manifestRef.current = mf;
            if (!savedGame) {
              void loadTierPack('easy', mf).catch(() => {});
            }
          })
          .catch(() => {
            // Offline or slow network: starter puzzle or local save is already playable
          });
      } catch (err) {
        if (!cancelled) {
          setLoadError({
            message: (err as Error).message || '初始化失败',
            retry: init,
          });
          setLoading(false);
          hydratedRef.current = true;
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  // Listen for external chrome.storage.sync updates without interrupting the active board
  useEffect(() => {
    if (!storage.subscribe) return;
    return storage.subscribe((key, newValue) => {
      if (key === KEY_PLAYED_V2) {
        const incoming = decodePlayedProgress(newValue);
        if (!incoming) return;
        const merged = mergePlayedProgress(playedProgressRef.current, incoming);
        if (arePlayedProgressEqual(playedProgressRef.current, merged)) return;
        playedProgressRef.current = merged;
        setPlayedProgress(merged);
        return;
      }

      if (key === KEY_SOLVED_V1) {
        const incoming = decodeSolvedProgress(newValue);
        if (!incoming) return;
        const merged = mergeSolvedProgress(solvedProgressRef.current, incoming);
        if (areSolvedProgressEqual(solvedProgressRef.current, merged)) return;
        solvedProgressRef.current = merged;
        setSolvedProgress(merged);
        return;
      }

      if (key === KEY_SETTINGS) {
        const incoming = parseGameSettings(newValue);
        if (!incoming || areSettingsEqual(settingsRef.current, incoming)) return;
        lastPersistedSettingsRef.current = incoming;
        settingsRef.current = incoming;
        applyThemeToDocument(incoming.theme);
        setSettings(incoming);
        setGame((prev) =>
          prev
            ? setErrorMode(setInputMode(prev, incoming.inputMode), incoming.errorMode)
            : prev,
        );
        return;
      }

      if (key === KEY_STATS) {
        if (!newValue || typeof newValue !== 'object' || Array.isArray(newValue)) return;
        const todayKey = getLocalDateKey();
        const incoming = normalizePlayerStats(newValue as Partial<PlayerStats>, todayKey);
        const merged = mergePlayerStats(statsRef.current, incoming, todayKey);
        if (arePlayerStatsEqual(statsRef.current, merged)) return;
        statsRef.current = merged;
        setStats(merged);
      }
    });
  }, [storage]);

  // Track live system color-scheme changes while preserving explicit overrides
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // Apply theme changes and persist local user settings (skip echo writes from remote sync/import)
  useEffect(() => {
    applyThemeToDocument(settings.theme);
    if (!hydratedRef.current) return;
    if (
      lastPersistedSettingsRef.current &&
      areSettingsEqual(lastPersistedSettingsRef.current, settings)
    ) {
      return;
    }
    lastPersistedSettingsRef.current = settings;
    void saveSettings(storage, settings);
  }, [settings, storage]);

  // Auto-save game state: immediate for board/notes/pause/win changes, throttled for pure timer ticks
  useEffect(() => {
    if (!game || !hydratedRef.current) return;

    const prevStatus = prevGameStatusRef.current;
    prevGameStatusRef.current = game.status;

    if (game.status === 'won' && !game.statsRecorded) {
      const todayKey = getLocalDateKey();
      const prevStats = statsRef.current;
      const isDiagonalWin = resolveGameVariant(game) === 'diagonal';
      const diagTier: DiagonalTier =
        game.source.tier === 'medium' || game.source.tier === 'hard'
          ? game.source.tier
          : 'easy';
      const prevTierStats = isDiagonalWin
        ? (prevStats.diagonal?.[diagTier] ?? createEmptyTierStats())
        : prevStats.tiers[game.source.tier];
      const previousBestSec = prevTierStats.bestTimeSec;
      const previousAvgSec =
        prevTierStats.completedCount > 0
          ? Math.round(prevTierStats.totalTimeSec / prevTierStats.completedCount)
          : null;
      const previousStreak = prevStats.daily.currentStreak;
      const previousTotalWins = sumTotalWins(prevStats);
      const isFirstDailyWinToday =
        !isDiagonalWin &&
        game.source.kind === 'daily' &&
        !prevStats.daily.completedDates.includes(game.source.dateKey);

      const { stats: nextStats, isNewBest } = recordGameWin(prevStats, game, todayKey);
      const isFirstClue17Win =
        !isDiagonalWin &&
        game.source.tier === 'clue17' &&
        prevStats.tiers.clue17.completedCount === 0 &&
        nextStats.tiers.clue17.completedCount > 0;
      if (nextStats !== prevStats) {
        statsRef.current = nextStats;
        setStats(nextStats);
        void saveMergedStats(storage, nextStats, todayKey).then((persisted) => {
          if (!arePlayerStatsEqual(statsRef.current, persisted)) {
            statsRef.current = persisted;
            setStats(persisted);
          }
        });
      }

      let isNewlySolvedClue17 = false;
      let solvedClue17Count = solvedProgressRef.current.clue17.length;
      const totalClue17Count = manifestRef.current?.tiers.clue17.count ?? 1000;
      if (!isDiagonalWin && game.source.tier === 'clue17') {
        const prevSolved = solvedProgressRef.current;
        const nextSolved = addSolvedClue17Index(prevSolved, game.source.puzzleIndex);
        isNewlySolvedClue17 = nextSolved !== prevSolved;
        solvedClue17Count = nextSolved.clue17.length;
        if (isNewlySolvedClue17) {
          solvedProgressRef.current = nextSolved;
          setSolvedProgress(nextSolved);
          void saveSolvedProgress(storage, nextSolved).then((persisted) => {
            const reconciled = mergeSolvedProgress(solvedProgressRef.current, persisted);
            if (!areSolvedProgressEqual(solvedProgressRef.current, reconciled)) {
              solvedProgressRef.current = reconciled;
              setSolvedProgress(reconciled);
            }
          });
        }
      }

      const marked: GameState = { ...game, statsRecorded: true };
      gameRef.current = marked;
      lastSavedGameRef.current = marked;
      setGame(marked);
      void saveGameState(storage, marked);
      void loadWinSummaryModule().then(({ buildWinSummary, findWinOriginCell }) => {
        const ctx: WinContext = {
          isNewBest,
          previousBestSec,
          previousAvgSec,
          originCell: findWinOriginCell(game),
          previousStreak,
          isFirstDailyWinToday,
          isFirstClue17Win,
          previousTotalWins,
          isNewlySolvedClue17,
          solvedClue17Count,
          totalClue17Count,
        };
        const tier = buildWinSummary(marked, nextStats, ctx).tier;
        triggerWinCeremony(ctx, tier);
      });
      return;
    }

    if (game.status === 'won' && prevStatus === 'playing') {
      const curStats = statsRef.current;
      const isDiagonalReplay = resolveGameVariant(game) === 'diagonal';
      const replayDiagTier: DiagonalTier =
        game.source.tier === 'medium' || game.source.tier === 'hard'
          ? game.source.tier
          : 'easy';
      const prevTierStats = isDiagonalReplay
        ? (curStats.diagonal?.[replayDiagTier] ?? createEmptyTierStats())
        : curStats.tiers[game.source.tier];
      const previousAvgSec =
        prevTierStats.completedCount > 0
          ? Math.round(prevTierStats.totalTimeSec / prevTierStats.completedCount)
          : null;
      const solvedClue17Count = solvedProgressRef.current.clue17.length;
      const totalClue17Count = manifestRef.current?.tiers.clue17.count ?? 1000;
      void loadWinSummaryModule().then(({ buildWinSummary, findWinOriginCell }) => {
        const ctx: WinContext = {
          isNewBest: false,
          previousBestSec: prevTierStats.bestTimeSec,
          previousAvgSec,
          originCell: findWinOriginCell(game),
          previousStreak: curStats.daily.currentStreak,
          isFirstDailyWinToday: false,
          isFirstClue17Win: false,
          previousTotalWins: sumTotalWins(curStats),
          isNewlySolvedClue17: false,
          solvedClue17Count,
          totalClue17Count,
        };
        const tier = buildWinSummary(game, curStats, ctx).tier;
        triggerWinCeremony(ctx, tier);
      });
    }

    const lastSaved = lastSavedGameRef.current;
    if (lastSaved === game) return;

    if (isOnlyElapsedSecChange(lastSaved, game)) {
      if (game.elapsedSec - lastSaved!.elapsedSec < TIMER_SAVE_INTERVAL_SEC) {
        return;
      }
    }

    lastSavedGameRef.current = game;
    void saveGameState(storage, game);
  }, [game, storage, triggerWinCeremony]);

  // 1-second game timer (paused while in Drill mode or modal dialogs)
  useEffect(() => {
    if (
      viewMode !== 'game' ||
      !game ||
      game.status !== 'playing' ||
      game.isPaused ||
      openDialog !== null
    ) {
      return;
    }
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setGame((prev) => (prev ? tickTimer(prev, 1) : prev));
    }, 1000);
    return () => window.clearInterval(id);
  }, [viewMode, game?.status, game?.isPaused, openDialog]);

  // Auto-pause on tab/panel hidden and immediately flush unsaved timer progress on hide/pagehide
  useEffect(() => {
    const flushGameState = (pauseIfPlaying: boolean) => {
      const current = gameRef.current;
      if (!current) return;
      const next =
        pauseIfPlaying && current.status === 'playing' && !current.isPaused
          ? setPaused(current, true)
          : current;
      if (next !== current) {
        gameRef.current = next;
        setGame(next);
      }
      if (hydratedRef.current && lastSavedGameRef.current !== next) {
        lastSavedGameRef.current = next;
        void saveGameState(storage, next);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        flushGameState(true);
      }
    };

    const onPageHide = () => {
      flushGameState(true);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [storage]);

  const handleRequestStepHint = useCallback(() => {
    const style = resolveHintStyle(settingsRef.current);
    void loadGameSolver().then(({ requestStepHint }) => {
      setGame((prev) => (prev ? requestStepHint(prev, style) : prev));
    });
  }, []);

  const handleRequestPlacementHint = useCallback(() => {
    void loadGameSolver().then(({ requestPlacementHint }) => {
      setGame((prev) => (prev ? requestPlacementHint(prev) : prev));
    });
  }, []);

  // Global keyboard navigation and shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (openDialog !== null) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (viewModeRef.current === 'drill') {
        const currentDrill = drillRef.current;
        const drillMod = drillStoreRef.current;
        if (!currentDrill || !drillMod || e.metaKey || e.ctrlKey || e.altKey) return;

        if (
          e.key === 'Enter' &&
          !(target instanceof Element && target.closest('button:not([role="gridcell"]), a[href]'))
        ) {
          if (currentDrill.status === 'solved') {
            e.preventDefault();
            void loadDrillEndgame(drillLevelRef.current, true);
            return;
          }
          if (currentDrill.activeChain) {
            e.preventDefault();
            setDrill((prev) => (prev ? drillMod.applyDrillHintSolution(prev) : prev));
            return;
          }
        }

        if (e.key === 'Escape') {
          if (currentDrill.scratchOrder.length > 0) {
            e.preventDefault();
            setDrill((prev) => (prev ? drillMod.clearDrillScratch(prev) : prev));
            return;
          }
          if (currentDrill.activeChain && currentDrill.status === 'playing') {
            e.preventDefault();
            setDrill((prev) => (prev ? drillMod.dismissDrillHint(prev) : prev));
          }
          return;
        }

        if (currentDrill.status !== 'playing') return;

        if (e.key >= '1' && e.key <= '9') {
          e.preventDefault();
          const digit = Number.parseInt(e.key, 10) as Digit;
          setDrill((prev) => (prev ? drillMod.pressDrillDigit(prev, digit) : prev));
          return;
        }

        if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
          if (currentDrill.selectedCell !== null) {
            e.preventDefault();
            const cell = currentDrill.selectedCell;
            setDrill((prev) => (prev ? drillMod.eraseDrillCell(prev, cell) : prev));
          }
          return;
        }

        if (
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        ) {
          e.preventDefault();
          setDrill((prev) => {
            if (!prev) return prev;
            const cur = prev.selectedCell ?? 0;
            let r = ROW_OF[cur]!;
            let c = COL_OF[cur]!;
            if (e.key === 'ArrowUp') r = (r + 8) % 9;
            else if (e.key === 'ArrowDown') r = (r + 1) % 9;
            else if (e.key === 'ArrowLeft') c = (c + 8) % 9;
            else if (e.key === 'ArrowRight') c = (c + 1) % 9;
            return drillMod.setDrillSelectedCell(prev, r * 9 + c);
          });
          return;
        }

        if (e.key === 'b' || e.key === 'B') {
          e.preventDefault();
          setDrill((prev) => (prev ? drillMod.toggleDrillHighlightBivalue(prev) : prev));
          return;
        }

        if (e.key === 'g' || e.key === 'G') {
          e.preventDefault();
          setDrill((prev) => (prev ? drillMod.toggleDrillScratchMode(prev) : prev));
          return;
        }

        if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          setDrill((prev) => (prev ? drillMod.toggleDrillNotesMode(prev) : prev));
          return;
        }

        if (e.key === 'm' || e.key === 'M') {
          e.preventDefault();
          const nextMode: InputMode =
            currentDrill.inputMode === 'cell-first' ? 'digit-first' : 'cell-first';
          setDrill((prev) => (prev ? drillMod.setDrillInputMode(prev, nextMode) : prev));
          return;
        }

        if (e.key === 'h' || e.key === 'H') {
          e.preventDefault();
          setDrill((prev) => (prev ? drillMod.requestDrillHint(prev) : prev));
        }
        return;
      }

      const currentGame = gameRef.current;
      if (!currentGame) return;

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          updateGameWithFeedback((prev) => undo(prev));
        } else if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          updateGameWithFeedback((prev) => redo(prev));
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === 'p' || e.key === 'P') {
        if (currentGame.status === 'playing') {
          e.preventDefault();
          setGame((prev) => (prev ? setPaused(prev, !prev.isPaused) : prev));
        }
        return;
      }

      if (e.key === 'Escape' && showHonorOverlay) {
        e.preventDefault();
        setShowHonorOverlay(false);
        return;
      }

      if (currentGame.isPaused || currentGame.status !== 'playing') return;

      if (e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const digit = Number.parseInt(e.key, 10) as Digit;
        updateGameWithFeedback((prev) => pressDigit(prev, digit));
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
        if (currentGame.selectedCell !== null) {
          e.preventDefault();
          const cell = currentGame.selectedCell;
          updateGameWithFeedback((prev) => eraseCell(prev, cell));
        }
        return;
      }

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        updateGameWithFeedback((prev) => {
          const cur = prev.selectedCell ?? 0;
          let r = ROW_OF[cur]!;
          let c = COL_OF[cur]!;
          if (e.key === 'ArrowUp') r = (r + 8) % 9;
          else if (e.key === 'ArrowDown') r = (r + 1) % 9;
          else if (e.key === 'ArrowLeft') c = (c + 8) % 9;
          else if (e.key === 'ArrowRight') c = (c + 1) % 9;
          return setSelectedCell(prev, r * 9 + c);
        });
        return;
      }

      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        const nextVal = !resolveHighlightBivalue(settingsRef.current);
        playTactileSound(
          nextVal ? 'toggle-on' : 'toggle-off',
          resolveSoundEnabled(settingsRef.current),
        );
        triggerHaptic('light', resolveHapticsEnabled(settingsRef.current));
        setSettings((prev) => ({
          ...prev,
          highlightBivalue: nextVal,
        }));
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        updateGameWithFeedback((prev) => toggleNotesMode(prev));
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        const nextMode: InputMode =
          currentGame.inputMode === 'cell-first' ? 'digit-first' : 'cell-first';
        setSettings((prev) => ({ ...prev, inputMode: nextMode }));
        updateGameWithFeedback((prev) => setInputMode(prev, nextMode));
        return;
      }

      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRequestPlacementHint();
        } else {
          handleRequestStepHint();
        }
        return;
      }

      if (
        e.key === 'Enter' &&
        isApplicableHint(currentGame.activeHint) &&
        !(target instanceof Element && target.closest('button:not([role="gridcell"]), a[href]'))
      ) {
        e.preventDefault();
        updateGameWithFeedback((prev) => applyActiveHint(prev));
        return;
      }

      if (e.key === 'Escape' && currentGame.activeHint) {
        e.preventDefault();
        setGame((prev) => (prev ? dismissHint(prev) : prev));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    openDialog,
    showHonorOverlay,
    loadDrillEndgame,
    handleRequestStepHint,
    handleRequestPlacementHint,
    updateGameWithFeedback,
  ]);

  const handleChangeTheme = useCallback((theme: ThemeMode) => {
    setSettings((prev) => ({ ...prev, theme }));
  }, []);

  const handleChangeErrorMode = useCallback((errorMode: ErrorCheckMode) => {
    setSettings((prev) => ({ ...prev, errorMode }));
    setGame((prev) => (prev ? setErrorMode(prev, errorMode) : prev));
  }, []);

  const handleChangeInputMode = useCallback(
    (inputMode: InputMode) => {
      setSettings((prev) => ({ ...prev, inputMode }));
      updateGameWithFeedback((prev) => setInputMode(prev, inputMode));
    },
    [updateGameWithFeedback],
  );

  const handleChangeHintStyle = useCallback((hintStyle: HintStyle) => {
    setSettings((prev) => ({ ...prev, hintStyle }));
  }, []);

  const handleChangeSoundEnabled = useCallback((soundEnabled: boolean) => {
    setSettings((prev) => ({ ...prev, soundEnabled }));
    if (soundEnabled) {
      unlockTactileAudio(true);
      playTactileSound('toggle-on', true);
    }
  }, []);

  const handleChangeHapticsEnabled = useCallback((hapticsEnabled: boolean) => {
    setSettings((prev) => ({ ...prev, hapticsEnabled }));
    if (hapticsEnabled) {
      triggerHaptic('light', true);
    }
  }, []);

  const handleToggleGameBivalue = useCallback(() => {
    const nextVal = !resolveHighlightBivalue(settingsRef.current);
    unlockTactileAudio(resolveSoundEnabled(settingsRef.current));
    playTactileSound(
      nextVal ? 'toggle-on' : 'toggle-off',
      resolveSoundEnabled(settingsRef.current),
    );
    triggerHaptic('light', resolveHapticsEnabled(settingsRef.current));
    setSettings((prev) => ({
      ...prev,
      highlightBivalue: nextVal,
    }));
  }, []);

  const handleSelectVariant = useCallback(
    (variant: SudokuVariant) => {
      if (viewModeRef.current === 'game' && activeVariantRef.current === variant) {
        return;
      }
      const current = gameRef.current;
      if (current && viewModeRef.current === 'game') {
        lastSavedGameRef.current = current;
        void saveGameState(storage, current);
      }

      setViewMode('game');
      if (current && resolveGameVariant(current) === variant) {
        setActiveVariant(variant);
        return;
      }

      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      void loadGameState(storage, variant)
        .then((saved) => {
          if (seq !== loadSeqRef.current) return;
          if (saved) {
            const activeSettings = settingsRef.current;
            let synced = setErrorMode(
              setInputMode(saved, activeSettings.inputMode),
              activeSettings.errorMode,
            );
            if (
              synced.status === 'won' &&
              (synced.selectedCell !== null || synced.activeDigit !== null)
            ) {
              synced = { ...synced, selectedCell: null, activeDigit: null };
            }
            prevGameStatusRef.current = synced.status;
            lastSavedGameRef.current = synced;
            setActiveVariant(variant);
            void saveActiveVariant(storage, variant);
            if (variant === 'diagonal') {
              const t = synced.source.tier;
              setActiveDiagonalTier(t === 'medium' || t === 'hard' ? t : 'easy');
            }
            resetWinCeremony();
            setGame(synced);
            setLoading(false);
            if (synced.status === 'won') {
              const curStats = statsRef.current;
              void loadWinSummaryModule().then(({ buildWinSummary }) => {
                if (seq === loadSeqRef.current) {
                  setWinTier(buildWinSummary(synced, curStats, EMPTY_WIN_CONTEXT).tier);
                }
              });
            }
            return;
          }
          if (variant === 'diagonal') {
            void startDiagonalGame(activeDiagonalTierRef.current);
          } else {
            void startTierGame('easy');
          }
        })
        .catch((err) => {
          if (seq === loadSeqRef.current) {
            setLoadError({
              message: (err as Error).message || '加载存档失败',
              retry: () => handleSelectVariant(variant),
            });
            setLoading(false);
          }
        });
    },
    [storage, resetWinCeremony, startDiagonalGame, startTierGame],
  );

  const handleSelectViewMode = useCallback(
    (mode: ViewMode) => {
      if (mode === 'game') {
        if (viewModeRef.current !== 'game') {
          setViewMode('game');
        }
        return;
      }
      if (viewModeRef.current === 'drill') {
        return;
      }
      if (gameRef.current) {
        lastSavedGameRef.current = gameRef.current;
        void saveGameState(storage, gameRef.current);
      }
      if (drillRef.current) {
        setViewMode('drill');
        return;
      }
      void loadDrillEndgame(drillLevelRef.current, false);
    },
    [storage, loadDrillEndgame],
  );

  const playStartCue = useCallback(() => {
    const soundEnabled = resolveSoundEnabled(settingsRef.current);
    const hapticsEnabled = resolveHapticsEnabled(settingsRef.current);
    unlockTactileAudio(soundEnabled);
    playTactileSound('start', soundEnabled);
    triggerHaptic('light', hapticsEnabled);
  }, []);

  const handleSelectDrillLevel = useCallback(
    (level: DrillLevel) => {
      playStartCue();
      void loadDrillEndgame(level, false);
    },
    [loadDrillEndgame, playStartCue],
  );

  const handleNextDrill = useCallback(() => {
    playStartCue();
    void loadDrillEndgame(drillLevelRef.current, true);
  }, [loadDrillEndgame, playStartCue]);

  const handleSelectDiagonalTier = useCallback(
    (tier: DiagonalTier) => {
      playStartCue();
      setViewMode('game');
      setActiveVariant('diagonal');
      const excludeIdx =
        game && resolveGameVariant(game) === 'diagonal' && game.source.tier === tier
          ? game.source.puzzleIndex
          : undefined;
      void startDiagonalGame(tier, undefined, undefined, undefined, excludeIdx);
    },
    [game, startDiagonalGame, playStartCue],
  );

  const handleSelectTier = useCallback(
    (tier: DifficultyTier) => {
      playStartCue();
      setViewMode('game');
      setActiveVariant('classic');
      const excludeIdx =
        game &&
        resolveGameVariant(game) === 'classic' &&
        game.source.kind === 'pack' &&
        game.source.tier === tier
          ? game.source.puzzleIndex
          : undefined;
      void startTierGame(tier, undefined, undefined, undefined, excludeIdx);
    },
    [game, startTierGame, playStartCue],
  );

  const handleNewGame = useCallback(() => {
    playStartCue();
    if (!game) {
      if (activeVariantRef.current === 'diagonal') {
        void startDiagonalGame(activeDiagonalTierRef.current);
      } else {
        void startTierGame('easy');
      }
      return;
    }
    if (resolveGameVariant(game) === 'diagonal') {
      const t = game.source.tier;
      const diagTier: DiagonalTier = t === 'medium' || t === 'hard' ? t : 'easy';
      void startDiagonalGame(diagTier, undefined, undefined, undefined, game.source.puzzleIndex);
      return;
    }
    const tier = game.source.tier;
    const excludeIdx = game.source.kind === 'pack' ? game.source.puzzleIndex : undefined;
    void startTierGame(tier, undefined, undefined, undefined, excludeIdx);
  }, [game, startDiagonalGame, startTierGame, playStartCue]);

  const handleRestartGame = useCallback(() => {
    playStartCue();
    resetWinCeremony();
    setGame((prev) => (prev ? restartGame(prev) : prev));
  }, [resetWinCeremony, playStartCue]);

  const handleResetStats = useCallback(() => {
    const empty = createEmptyPlayerStats();
    const emptySolved = createEmptySolvedProgress();
    statsRef.current = empty;
    solvedProgressRef.current = emptySolved;
    setStats(empty);
    setSolvedProgress(emptySolved);
    void saveStats(storage, empty);
    void resetSolvedProgress(storage);
    void clearDailyGameState(storage);
    showToast('已重置全部统计记录');
  }, [storage, showToast]);

  const handleClearCache = useCallback(async () => {
    await clearPackCache();
    showToast('已清理离线分片缓存，下次切换难度时将重新校验加载');
  }, [showToast]);

  const buildCurrentProgressJson = useCallback(async () => {
    const { serializeProgressBackup } = await loadBackupModule();
    return serializeProgressBackup({
      settings: settingsRef.current,
      stats: statsRef.current,
      played: playedProgressRef.current,
      solved: solvedProgressRef.current,
      diagonalPlayed: diagonalPlayedRef.current,
    });
  }, []);

  const handleExportProgress = useCallback(() => {
    void Promise.all([buildCurrentProgressJson(), loadBackupModule()]).then(
      ([json, { buildBackupFilename }]) => {
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = buildBackupFilename(getLocalDateKey());
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('已导出进度备份文件');
      },
    );
  }, [buildCurrentProgressJson, showToast]);

  const handleImportProgressText = useCallback(
    async (text: string): Promise<ImportFeedback> => {
      const todayKey = getLocalDateKey();
      const { applyProgressBackup, parseProgressBackup } = await loadBackupModule();
      const parsed = parseProgressBackup(text, todayKey);
      if (!parsed.ok) {
        return { ok: false, message: parsed.error };
      }

      const applied = await applyProgressBackup(
        storage,
        {
          stats: statsRef.current,
          played: playedProgressRef.current,
          solved: solvedProgressRef.current,
          diagonalPlayed: diagonalPlayedRef.current,
        },
        parsed.backup,
        todayKey,
      );

      lastPersistedSettingsRef.current = applied.settings;
      settingsRef.current = applied.settings;
      statsRef.current = applied.stats;
      playedProgressRef.current = applied.played;
      solvedProgressRef.current = applied.solved;
      diagonalPlayedRef.current = applied.diagonalPlayed;

      applyThemeToDocument(applied.settings.theme);
      setSettings(applied.settings);
      setStats(applied.stats);
      setPlayedProgress(applied.played);
      setSolvedProgress(applied.solved);
      setDiagonalPlayed(applied.diagonalPlayed);
      setGame((prev) =>
        prev
          ? setErrorMode(
              setInputMode(prev, applied.settings.inputMode),
              applied.settings.errorMode,
            )
          : prev,
      );

      const clue17Suffix =
        applied.solvedClue17Count > 0 ? `，已攻克 17 提示 ${applied.solvedClue17Count} 题` : '';
      const message = `导入成功：已合并设置、战绩与进度（已做 ${applied.totalPlayedCount} 题${clue17Suffix}）`;
      showToast(message);
      return { ok: true, message };
    },
    [storage, showToast],
  );

  const handleImportProgress = useCallback(
    async (file: File): Promise<ImportFeedback> => {
      if (file.size > MAX_BACKUP_BYTES) {
        return {
          ok: false,
          message: '备份文件过大（超过 1 MB），请确认选择的是 17 Sudoku 备份文件。',
        };
      }
      const text = await file.text();
      return handleImportProgressText(text);
    },
    [handleImportProgressText],
  );

  const activeTier: DifficultyTier =
    game && resolveGameVariant(game) === 'classic' ? game.source.tier : 'easy';
  const isDaily =
    activeVariant === 'classic' && game?.source.kind === 'daily';
  const isDrill = viewMode === 'drill';
  const dailyCompleted = stats.daily.completedDates.includes(todayDateKey);
  const resolvedTheme = resolveTheme(settings.theme, systemPrefersDark);
  const highlightBivalue = resolveHighlightBivalue(settings);
  const drillBoardGame = useMemo(() => (drill ? drillToBoardGame(drill) : null), [drill]);
  const drillConflictCells = useMemo(
    () => (drill && drillStoreRef.current ? drillStoreRef.current.getDrillConflictCells(drill) : undefined),
    [drill],
  );
  const drillChainOverlay = useMemo(
    () =>
      drill?.activeChain
        ? { chain: drill.activeChain, stepIndex: drill.chainStepIndex }
        : null,
    [drill?.activeChain, drill?.chainStepIndex],
  );

  return (
    <div className={styles.page}>
      <main className={styles.shell}>
        {confettiBurstKey > 0 ? (
          <Suspense fallback={null}>
            <LazyWinConfetti burstKey={confettiBurstKey} theme={resolvedTheme} tier={winTier} />
          </Suspense>
        ) : null}
        <Header
          game={game}
          activeVariant={activeVariant}
          activeTier={activeTier}
          activeDiagonalTier={activeDiagonalTier}
          isDaily={isDaily}
          isDrill={isDrill}
          drillLevel={drillLevel}
          drill={drill}
          drillStats={drillStats}
          dailyDateKey={todayDateKey}
          dailyCompleted={dailyCompleted}
          loading={loading}
          compactHeader={compactHeader}
          onSelectTier={handleSelectTier}
          onSelectDiagonalTier={handleSelectDiagonalTier}
          onStartDaily={() => {
            if (dailyCompleted) {
              const soundEnabled = resolveSoundEnabled(settingsRef.current);
              unlockTactileAudio(soundEnabled);
              playTactileSound('tap', soundEnabled);
              triggerHaptic('light', resolveHapticsEnabled(settingsRef.current));
            } else {
              playStartCue();
            }
            setViewMode('game');
            setActiveVariant('classic');
            void startDailyGame();
          }}
          onSelectViewMode={handleSelectViewMode}
          onSelectVariant={handleSelectVariant}
          onSelectDrillLevel={handleSelectDrillLevel}
          onNextDrill={handleNextDrill}
          onPause={() => setGame((prev) => (prev ? setPaused(prev, true) : prev))}
          onOpenStats={() => setOpenDialog('stats')}
          onOpenSettings={() => setOpenDialog('settings')}
        />

        {loadError ? (
          <div className={styles.errorCard} role="alert">
            <p>{loadError.message}</p>
            <button
              type="button"
              className={styles.retryBtn}
              onClick={loadError.retry}
            >
              重试加载
            </button>
          </div>
        ) : isDrill ? (
          loading && !drill ? (
            <div className={styles.loadingBoard} aria-busy="true">
              正在抽取双值格反证残局…
            </div>
          ) : drill && drillBoardGame ? (
            <>
              <Board
                game={drillBoardGame}
                highlightBivalue={drill.highlightBivalue}
                chainOverlay={drillChainOverlay}
                scratchGrid={drill.scratchGrid}
                scratchOrder={drill.scratchOrder}
                extraErrorCells={drillConflictCells}
                cellEffect={drillCellEffect}
                onCellTap={(cell) =>
                  updateDrillWithFeedback((prev, mod) => mod.tapDrillCell(prev, cell))
                }
                onResume={() => {}}
              />
              <Suspense fallback={null}>
                <LazyDrillControls
                  drill={drill}
                  onPressDigit={(digit) =>
                    updateDrillWithFeedback((prev, mod) => mod.pressDrillDigit(prev, digit))
                  }
                  onErase={() =>
                    updateDrillWithFeedback((prev, mod) =>
                      prev.selectedCell !== null ? mod.eraseDrillCell(prev, prev.selectedCell) : prev,
                    )
                  }
                  onToggleBivalue={() =>
                    updateDrillWithFeedback((prev, mod) => mod.toggleDrillHighlightBivalue(prev))
                  }
                  onToggleScratch={() =>
                    updateDrillWithFeedback((prev, mod) => mod.toggleDrillScratchMode(prev))
                  }
                  onUndoScratch={() =>
                    updateDrillWithFeedback((prev, mod) => mod.undoDrillScratch(prev))
                  }
                  onClearScratch={() =>
                    updateDrillWithFeedback((prev, mod) => mod.clearDrillScratch(prev))
                  }
                  onToggleNotes={() =>
                    updateDrillWithFeedback((prev, mod) => mod.toggleDrillNotesMode(prev))
                  }
                  onToggleAllNotes={() =>
                    updateDrillWithFeedback((prev, mod) => mod.toggleDrillAllNotes(prev))
                  }
                  onChangeInputMode={(mode) =>
                    updateDrillWithFeedback((prev, mod) => mod.setDrillInputMode(prev, mode))
                  }
                  onRequestHint={() =>
                    updateDrillWithFeedback((prev, mod) => mod.requestDrillHint(prev))
                  }
                  onApplyHint={() =>
                    updateDrillWithFeedback((prev, mod) => mod.applyDrillHintSolution(prev))
                  }
                  onDismissHint={() =>
                    updateDrillWithFeedback((prev, mod) => mod.dismissDrillHint(prev))
                  }
                  onStepChain={(delta) =>
                    updateDrillWithFeedback((prev, mod) => mod.stepDrillChain(prev, delta))
                  }
                  onSelectChainStep={(idx) =>
                    updateDrillWithFeedback((prev, mod) => mod.setDrillChainStep(prev, idx))
                  }
                  onNextDrill={handleNextDrill}
                />
              </Suspense>
            </>
          ) : null
        ) : loading && !game ? (
          <div className={styles.loadingBoard} aria-busy="true">
            正在校验并加载离线题库…
          </div>
        ) : game ? (
          <>
            <Board
              game={game}
              highlightBivalue={highlightBivalue}
              celebrateWin={freshWin}
              winOriginCell={winContext.originCell}
              pulseCells={pulseState.cells}
              pulseSeq={pulseState.seq}
              cellEffect={cellEffect}
              pauseTip={pauseTip}
              winOverlay={
                game.status === 'won' && showHonorOverlay ? (
                  <Suspense fallback={null}>
                    <LazyWinHonorOverlay
                      game={game}
                      stats={stats}
                      winContext={winContext}
                      loading={loading}
                      onNextPuzzle={handleNewGame}
                      onDismissToBoard={() => setShowHonorOverlay(false)}
                    />
                  </Suspense>
                ) : null
              }
              loading={loading}
              onCellTap={(cell) => updateGameWithFeedback((prev) => tapCell(prev, cell))}
              onResume={() => setGame((prev) => (prev ? setPaused(prev, false) : prev))}
              onRestartGame={handleRestartGame}
              onNewGame={handleNewGame}
            />

            {game.activeHint && !game.isPaused ? (
              <Suspense fallback={null}>
                <LazyHintBanner
                  activeHint={game.activeHint}
                  isDiagonal={resolveGameVariant(game) === 'diagonal'}
                  onApply={() => updateGameWithFeedback((prev) => applyActiveHint(prev))}
                  onJumpToPlacement={handleRequestPlacementHint}
                  onRevealFallback={() =>
                    updateGameWithFeedback((prev) => applySolutionFallbackHint(prev))
                  }
                  onStepChain={(delta) =>
                    updateGameWithFeedback((prev) => stepActiveChainHint(prev, delta))
                  }
                  onSelectChainStep={(idx) =>
                    updateGameWithFeedback((prev) => setActiveChainStep(prev, idx))
                  }
                  onDismiss={() => setGame((prev) => (prev ? dismissHint(prev) : prev))}
                />
              </Suspense>
            ) : null}

            {game.status === 'won' ? (
              <Suspense fallback={null}>
                <LazyWinPanel
                  game={game}
                  stats={stats}
                  isNewBest={winContext.isNewBest}
                  honorOverlayOpen={showHonorOverlay}
                  autoFocusNext={freshWin}
                  loading={loading}
                  onNextPuzzle={handleNewGame}
                  onRestartGame={handleRestartGame}
                  onOpenStats={() => setOpenDialog('stats')}
                  onDismissHonor={() => setShowHonorOverlay(false)}
                />
              </Suspense>
            ) : (
              <Keypad
                game={game}
                highlightBivalue={highlightBivalue}
                onPressDigit={(digit) =>
                  updateGameWithFeedback((prev) => pressDigit(prev, digit))
                }
                onUndo={() => updateGameWithFeedback((prev) => undo(prev))}
                onRedo={() => updateGameWithFeedback((prev) => redo(prev))}
                onErase={() =>
                  updateGameWithFeedback((prev) =>
                    prev.selectedCell !== null ? eraseCell(prev, prev.selectedCell) : prev,
                  )
                }
                onToggleNotes={() =>
                  updateGameWithFeedback((prev) => toggleNotesMode(prev))
                }
                onToggleAllNotes={() =>
                  updateGameWithFeedback((prev) => toggleAllNotes(prev))
                }
                onToggleBivalue={handleToggleGameBivalue}
                onStepHint={handleRequestStepHint}
                onPlacementHint={handleRequestPlacementHint}
                onChangeInputMode={handleChangeInputMode}
              />
            )}
          </>
        ) : null}

        {toastMsg ? (
          <div
            ref={toastRef}
            popover={supportsPopover ? 'manual' : undefined}
            className={styles.toast}
            role="status"
            aria-live="polite"
          >
            {toastMsg}
          </div>
        ) : null}
      </main>

      {openDialog === 'stats' ? (
        <StatsDialog
          open
          stats={stats}
          todayDateKey={todayDateKey}
          clue17SolvedCount={solvedProgress.clue17.length}
          clue17TotalCount={manifest?.tiers.clue17.count ?? 1000}
          onClose={() => setOpenDialog((cur) => (cur === 'stats' ? null : cur))}
          onResetStats={handleResetStats}
        />
      ) : null}

      {openDialog === 'settings' ? (
        <Suspense fallback={null}>
          <LazySettingsDialog
            open
            settings={settings}
            resolvedTheme={resolvedTheme}
            manifest={manifest}
            appVersion={appVersion}
            canRestart={game !== null}
            onClose={() => setOpenDialog((cur) => (cur === 'settings' ? null : cur))}
            onChangeTheme={handleChangeTheme}
            onChangeErrorMode={handleChangeErrorMode}
            onChangeInputMode={handleChangeInputMode}
            onChangeHintStyle={handleChangeHintStyle}
            onChangeSoundEnabled={handleChangeSoundEnabled}
            onChangeHapticsEnabled={handleChangeHapticsEnabled}
            onRestartGame={handleRestartGame}
            onClearCache={() => void handleClearCache()}
            onExportProgress={handleExportProgress}
            onImportProgress={handleImportProgress}
            onGetProgressText={buildCurrentProgressJson}
            onImportProgressText={handleImportProgressText}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
