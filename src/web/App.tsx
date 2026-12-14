import { useCallback, useEffect, useRef, useState } from 'react';
import { COL_OF, ROW_OF } from '../core/index.ts';
import type { DifficultyTier, Digit, PackManifest } from '../core/types.ts';
import {
  buildDailyEntry,
  getLocalDateKey,
  selectDailyChallenge,
} from './packs/daily.ts';
import { clearPackCache, loadManifest, loadTierPack } from './packs/loader.ts';
import {
  DEFAULT_SETTINGS,
  applyActiveHint,
  applySolutionFallbackHint,
  arePlayerStatsEqual,
  areSettingsEqual,
  createEmptyPlayerStats,
  createGameState,
  dismissHint,
  eraseCell,
  mergePlayerStats,
  normalizePlayerStats,
  parseGameSettings,
  pickNextUnplayedIndex,
  pressDigit,
  recordGameWin,
  redo,
  requestPlacementHint,
  requestStepHint,
  resolveTheme,
  restartGame,
  setErrorMode,
  setInputMode,
  setPaused,
  setSelectedCell,
  tapCell,
  tickTimer,
  toggleAllNotes,
  toggleNotesMode,
  undo,
  type ActiveHint,
  type ErrorCheckMode,
  type GameSettings,
  type GameState,
  type InputMode,
  type PlayerStats,
  type ResolvedTheme,
  type ThemeMode,
} from './state/game-store.ts';
import {
  KEY_PLAYED_V2,
  KEY_SETTINGS,
  KEY_SOLVED_V1,
  KEY_STATS,
  loadGameState,
  loadPlayedProgress,
  loadSettings,
  loadSolvedProgress,
  loadStats,
  resetSolvedProgress,
  saveGameState,
  saveMergedStats,
  savePlayedProgress,
  saveSettings,
  saveSolvedProgress,
  saveStats,
} from './state/persistence.ts';
import {
  MAX_BACKUP_BYTES,
  applyProgressBackup,
  buildBackupFilename,
  parseProgressBackup,
  serializeProgressBackup,
} from './state/backup.ts';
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
import { Board } from './components/Board.tsx';
import { Header } from './components/Header.tsx';
import { HintBanner } from './components/HintBanner.tsx';
import { Keypad } from './components/Keypad.tsx';
import { SettingsDialog, type ImportFeedback } from './components/SettingsDialog.tsx';
import { StatsDialog } from './components/StatsDialog.tsx';
import { WinConfetti } from './components/WinConfetti.tsx';
import { WinHonorOverlay } from './components/WinHonorOverlay.tsx';
import { WinPanel } from './components/WinPanel.tsx';
import { detectCompletedPulses } from './utils/completion-pulse.ts';
import { getTotalWins } from './utils/milestones.ts';
import { pickNextPauseTip, type PauseTip } from './utils/pause-tips.ts';
import {
  buildWinSummary,
  findWinOriginCell,
  type WinContext,
  type WinTier,
} from './utils/win-summary.ts';
import styles from './App.module.css';

const THEME_CYCLE: readonly ResolvedTheme[] = ['eyecare', 'dark', 'light'];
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

function isApplicableHint(hint: ActiveHint | null): boolean {
  if (!hint) return false;
  return (
    (hint.mode === 'step' && hint.result.status === 'step') ||
    (hint.mode === 'placement' && hint.result.status === 'placement')
  );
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
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark);
  const [stats, setStats] = useState<PlayerStats>(createEmptyPlayerStats);
  const [playedProgress, setPlayedProgress] = useState<PlayedProgress>(createEmptyPlayedProgress);
  const [solvedProgress, setSolvedProgress] = useState<SolvedProgress>(createEmptySolvedProgress);
  const [game, setGame] = useState<GameState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
  const [winContext, setWinContext] = useState<WinContext>(EMPTY_WIN_CONTEXT);
  const [freshWin, setFreshWin] = useState<boolean>(false);
  const [showHonorOverlay, setShowHonorOverlay] = useState<boolean>(false);
  const [confettiBurstKey, setConfettiBurstKey] = useState<number>(0);
  const [pulseState, setPulseState] = useState<{
    readonly seq: number;
    readonly cells: ReadonlyMap<number, number>;
  }>({ seq: 0, cells: EMPTY_PULSE_CELLS });
  const [pauseTip, setPauseTip] = useState<PauseTip | null>(null);

  const hydratedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const toastRef = useRef<HTMLDivElement>(null);
  const supportsPopover =
    typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
  const honorTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const pulsedUnitsRef = useRef<Set<string>>(new Set());
  const prevGameForEffectsRef = useRef<GameState | null>(null);
  const lastPauseTipIdRef = useRef<string | null>(null);
  const prevGameStatusRef = useRef<GameState['status'] | null>(null);
  const gameRef = useRef<GameState | null>(game);
  gameRef.current = game;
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
    pulsedUnitsRef.current.clear();
    setPulseState((cur) => (cur.cells.size > 0 ? { ...cur, cells: EMPTY_PULSE_CELLS } : cur));
  }, []);

  const resetWinCeremony = useCallback(() => {
    clearHonorTimer();
    clearPulseState();
    setFreshWin(false);
    setShowHonorOverlay(false);
    setConfettiBurstKey(0);
    setWinContext(EMPTY_WIN_CONTEXT);
  }, [clearHonorTimer, clearPulseState]);

  const triggerWinCeremony = useCallback(
    (ctx: WinContext) => {
      clearHonorTimer();
      setWinContext(ctx);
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
    return () => {
      clearHonorTimer();
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    };
  }, [clearHonorTimer]);

  // Detect mid-game row/col/box/digit completion pulses and pause-overlay bookmark transitions
  useEffect(() => {
    const prev = prevGameForEffectsRef.current;
    prevGameForEffectsRef.current = game;

    if (!game) return;

    if (game.isPaused && !prev?.isPaused) {
      const nextTip = pickNextPauseTip(lastPauseTipIdRef.current);
      lastPauseTipIdRef.current = nextTip.id;
      setPauseTip(nextTip);
    }

    if (!prev || !hydratedRef.current) return;

    const pulse = detectCompletedPulses(prev, game, pulsedUnitsRef.current, {
      includeDigitInConflict: true,
    });
    if (pulse.completedKeys.length === 0) return;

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
  }, [game]);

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

  const startTierGame = useCallback(
    async (
      tier: DifficultyTier,
      overrideManifest?: PackManifest | null,
      overrideSettings?: GameSettings,
      overridePlayed?: PlayedProgress,
      excludeIndex?: number,
    ) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const mf = overrideManifest ?? (await loadManifest());
        if (seq !== loadSeqRef.current) return;
        if (mf !== manifestRef.current) {
          manifestRef.current = mf;
          setManifest(mf);
        }

        const pack = await loadTierPack(tier, mf);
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
          { settings: activeSettings },
        );
        resetWinCeremony();
        setGame(nextGame);
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setErrorMsg((err as Error).message || '题库加载失败');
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
      current.source.kind === 'daily' &&
      current.source.dateKey === dateKey &&
      current.status === 'playing'
    ) {
      return;
    }

    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const mf = await loadManifest();
      if (seq !== loadSeqRef.current) return;
      if (mf !== manifestRef.current) {
        manifestRef.current = mf;
        setManifest(mf);
      }

      const selection = selectDailyChallenge(dateKey, mf);
      const pack = await loadTierPack(selection.tier, mf);
      if (seq !== loadSeqRef.current) return;

      const baseEntry = pack.entries[selection.puzzleIndex]!;
      const dailyEntry = buildDailyEntry(baseEntry, selection.transformSeed);

      const nextGame = createGameState(
        dailyEntry,
        {
          kind: 'daily',
          tier: selection.tier,
          puzzleIndex: selection.puzzleIndex,
          dateKey,
        },
        { settings: settingsRef.current },
      );
      resetWinCeremony();
      setGame(nextGame);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setErrorMsg((err as Error).message || '每日挑战加载失败');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [resetWinCeremony]);

  // Initial hydration on mount
  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    async function init() {
      try {
        const [loadedSettings, loadedStats, loadedPlayed, loadedSolved, savedGame] =
          await Promise.all([
            loadSettings(storage),
            loadStats(storage, getLocalDateKey()),
            loadPlayedProgress(storage),
            loadSolvedProgress(storage),
            loadGameState(storage),
          ]);
        if (cancelled) return;

        const mergedPlayed = mergePlayedProgress(playedProgressRef.current, loadedPlayed);
        const mergedSolved = mergeSolvedProgress(solvedProgressRef.current, loadedSolved);
        const mergedStats = mergePlayerStats(statsRef.current, loadedStats, getLocalDateKey());
        lastPersistedSettingsRef.current = loadedSettings;
        setSettings(loadedSettings);
        applyThemeToDocument(loadedSettings.theme);
        setStats(mergedStats);
        setPlayedProgress(mergedPlayed);
        setSolvedProgress(mergedSolved);
        settingsRef.current = loadedSettings;
        statsRef.current = mergedStats;
        playedProgressRef.current = mergedPlayed;
        solvedProgressRef.current = mergedSolved;

        let mf: PackManifest | null = null;
        try {
          mf = await loadManifest();
          if (!cancelled) {
            setManifest(mf);
            manifestRef.current = mf;
          }
        } catch (mfErr) {
          if (!savedGame) throw mfErr;
        }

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
          if (!cancelled) {
            setGame(synced);
            setLoading(false);
          }
        } else {
          await startTierGame('easy', mf, loadedSettings, mergedPlayed);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg((err as Error).message || '初始化失败');
          setLoading(false);
        }
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [storage, startTierGame]);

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
      const prevTierStats = prevStats.tiers[game.source.tier];
      const previousBestSec = prevTierStats.bestTimeSec;
      const previousAvgSec =
        prevTierStats.completedCount > 0
          ? Math.round(prevTierStats.totalTimeSec / prevTierStats.completedCount)
          : null;
      const previousStreak = prevStats.daily.currentStreak;
      const previousTotalWins = getTotalWins(prevStats);
      const isFirstDailyWinToday =
        game.source.kind === 'daily' &&
        !prevStats.daily.completedDates.includes(game.source.dateKey);
      const originCell = findWinOriginCell(game);

      const { stats: nextStats, isNewBest } = recordGameWin(prevStats, game, todayKey);
      const isFirstClue17Win =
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
      if (game.source.tier === 'clue17') {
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
      triggerWinCeremony({
        isNewBest,
        previousBestSec,
        previousAvgSec,
        originCell,
        previousStreak,
        isFirstDailyWinToday,
        isFirstClue17Win,
        previousTotalWins,
        isNewlySolvedClue17,
        solvedClue17Count,
        totalClue17Count,
      });
      return;
    }

    if (game.status === 'won' && prevStatus === 'playing') {
      const curStats = statsRef.current;
      const prevTierStats = curStats.tiers[game.source.tier];
      const previousAvgSec =
        prevTierStats.completedCount > 0
          ? Math.round(prevTierStats.totalTimeSec / prevTierStats.completedCount)
          : null;
      triggerWinCeremony({
        isNewBest: false,
        previousBestSec: prevTierStats.bestTimeSec,
        previousAvgSec,
        originCell: findWinOriginCell(game),
        previousStreak: curStats.daily.currentStreak,
        isFirstDailyWinToday: false,
        isFirstClue17Win: false,
        previousTotalWins: getTotalWins(curStats),
        isNewlySolvedClue17: false,
        solvedClue17Count: solvedProgressRef.current.clue17.length,
        totalClue17Count: manifestRef.current?.tiers.clue17.count ?? 1000,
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

  // 1-second game timer
  useEffect(() => {
    if (!game || game.status !== 'playing' || game.isPaused || openDialog !== null) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setGame((prev) => (prev ? tickTimer(prev, 1) : prev));
    }, 1000);
    return () => window.clearInterval(id);
  }, [game?.status, game?.isPaused, openDialog]);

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

  // Global keyboard navigation and shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const currentGame = gameRef.current;
      if (openDialog !== null || !currentGame) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          setGame((prev) => (prev ? undo(prev) : prev));
        } else if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          setGame((prev) => (prev ? redo(prev) : prev));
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
        setGame((prev) => (prev ? pressDigit(prev, digit) : prev));
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
        if (currentGame.selectedCell !== null) {
          e.preventDefault();
          const cell = currentGame.selectedCell;
          setGame((prev) => (prev ? eraseCell(prev, cell) : prev));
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
        setGame((prev) => {
          if (!prev) return prev;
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

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setGame((prev) => (prev ? toggleNotesMode(prev) : prev));
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        const nextMode: InputMode =
          currentGame.inputMode === 'cell-first' ? 'digit-first' : 'cell-first';
        setSettings((prev) => ({ ...prev, inputMode: nextMode }));
        setGame((prev) => (prev ? setInputMode(prev, nextMode) : prev));
        return;
      }

      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setGame((prev) =>
          prev ? (e.shiftKey ? requestPlacementHint(prev) : requestStepHint(prev)) : prev,
        );
        return;
      }

      if (
        e.key === 'Enter' &&
        isApplicableHint(currentGame.activeHint) &&
        !(target instanceof Element && target.closest('button:not([role="gridcell"]), a[href]'))
      ) {
        e.preventDefault();
        setGame((prev) => (prev ? applyActiveHint(prev) : prev));
        return;
      }

      if (e.key === 'Escape' && currentGame.activeHint) {
        e.preventDefault();
        setGame((prev) => (prev ? dismissHint(prev) : prev));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openDialog, showHonorOverlay]);

  const handleChangeTheme = useCallback((theme: ThemeMode) => {
    setSettings((prev) => ({ ...prev, theme }));
  }, []);

  const handleCycleTheme = useCallback(() => {
    setSettings((prev) => {
      const current = resolveTheme(prev.theme, systemPrefersDark);
      const idx = THEME_CYCLE.indexOf(current);
      const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length]!;
      return { ...prev, theme: nextTheme };
    });
  }, [systemPrefersDark]);

  const handleChangeErrorMode = useCallback((errorMode: ErrorCheckMode) => {
    setSettings((prev) => ({ ...prev, errorMode }));
    setGame((prev) => (prev ? setErrorMode(prev, errorMode) : prev));
  }, []);

  const handleChangeInputMode = useCallback((inputMode: InputMode) => {
    setSettings((prev) => ({ ...prev, inputMode }));
    setGame((prev) => (prev ? setInputMode(prev, inputMode) : prev));
  }, []);

  const handleSelectTier = useCallback(
    (tier: DifficultyTier) => {
      const excludeIdx =
        game && game.source.kind === 'pack' && game.source.tier === tier
          ? game.source.puzzleIndex
          : undefined;
      void startTierGame(tier, undefined, undefined, undefined, excludeIdx);
    },
    [game, startTierGame],
  );

  const handleNewGame = useCallback(() => {
    if (!game) {
      void startTierGame('easy');
      return;
    }
    const tier = game.source.tier;
    const excludeIdx = game.source.kind === 'pack' ? game.source.puzzleIndex : undefined;
    void startTierGame(tier, undefined, undefined, undefined, excludeIdx);
  }, [game, startTierGame]);

  const handleRestartGame = useCallback(() => {
    resetWinCeremony();
    setGame((prev) => (prev ? restartGame(prev) : prev));
  }, [resetWinCeremony]);

  const handleResetStats = useCallback(() => {
    const empty = createEmptyPlayerStats();
    const emptySolved = createEmptySolvedProgress();
    statsRef.current = empty;
    solvedProgressRef.current = emptySolved;
    setStats(empty);
    setSolvedProgress(emptySolved);
    void saveStats(storage, empty);
    void resetSolvedProgress(storage);
    showToast('已重置全部统计记录');
  }, [storage, showToast]);

  const handleClearCache = useCallback(async () => {
    await clearPackCache();
    showToast('已清理离线分片缓存，下次切换难度时将重新校验加载');
  }, [showToast]);

  const buildCurrentProgressJson = useCallback(() => {
    return serializeProgressBackup({
      settings: settingsRef.current,
      stats: statsRef.current,
      played: playedProgressRef.current,
      solved: solvedProgressRef.current,
    });
  }, []);

  const handleExportProgress = useCallback(() => {
    const json = buildCurrentProgressJson();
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
  }, [buildCurrentProgressJson, showToast]);

  const handleImportProgressText = useCallback(
    async (text: string): Promise<ImportFeedback> => {
      const todayKey = getLocalDateKey();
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
        },
        parsed.backup,
        todayKey,
      );

      lastPersistedSettingsRef.current = applied.settings;
      settingsRef.current = applied.settings;
      statsRef.current = applied.stats;
      playedProgressRef.current = applied.played;
      solvedProgressRef.current = applied.solved;

      applyThemeToDocument(applied.settings.theme);
      setSettings(applied.settings);
      setStats(applied.stats);
      setPlayedProgress(applied.played);
      setSolvedProgress(applied.solved);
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

  const activeTier: DifficultyTier = game?.source.tier ?? 'easy';
  const isDaily = game?.source.kind === 'daily';
  const dailyCompleted = stats.daily.completedDates.includes(todayDateKey);
  const resolvedTheme = resolveTheme(settings.theme, systemPrefersDark);
  const winTier: WinTier =
    game?.status === 'won' ? buildWinSummary(game, stats, winContext).tier : 'highlight';

  return (
    <div className={styles.page}>
      <main className={styles.shell}>
        <WinConfetti burstKey={confettiBurstKey} theme={resolvedTheme} tier={winTier} />
        <Header
          game={game}
          activeTier={activeTier}
          isDaily={isDaily}
          dailyDateKey={todayDateKey}
          dailyCompleted={dailyCompleted}
          theme={settings.theme}
          resolvedTheme={resolvedTheme}
          loading={loading}
          compactHeader={compactHeader}
          onSelectTier={handleSelectTier}
          onStartDaily={() => void startDailyGame()}
          onNewGame={handleNewGame}
          onTogglePause={() =>
            setGame((prev) => (prev ? setPaused(prev, !prev.isPaused) : prev))
          }
          onCycleTheme={handleCycleTheme}
          onOpenStats={() => setOpenDialog('stats')}
          onOpenSettings={() => setOpenDialog('settings')}
        />

        {errorMsg ? (
          <div className={styles.errorCard} role="alert">
            <p>{errorMsg}</p>
            <button
              type="button"
              className={styles.retryBtn}
              onClick={() => void startTierGame(activeTier)}
            >
              重试加载
            </button>
          </div>
        ) : loading && !game ? (
          <div className={styles.loadingBoard} aria-busy="true">
            正在校验并加载离线题库…
          </div>
        ) : game ? (
          <>
            <Board
              game={game}
              celebrateWin={freshWin}
              winOriginCell={winContext.originCell}
              pulseCells={pulseState.cells}
              pulseSeq={pulseState.seq}
              pauseTip={pauseTip}
              winOverlay={
                game.status === 'won' && showHonorOverlay ? (
                  <WinHonorOverlay
                    game={game}
                    stats={stats}
                    winContext={winContext}
                    loading={loading}
                    onNextPuzzle={handleNewGame}
                    onDismissToBoard={() => setShowHonorOverlay(false)}
                  />
                ) : null
              }
              onCellTap={(cell) => setGame((prev) => (prev ? tapCell(prev, cell) : prev))}
              onResume={() => setGame((prev) => (prev ? setPaused(prev, false) : prev))}
            />

            {game.activeHint && !game.isPaused ? (
              <HintBanner
                activeHint={game.activeHint}
                onApply={() => setGame((prev) => (prev ? applyActiveHint(prev) : prev))}
                onJumpToPlacement={() =>
                  setGame((prev) => (prev ? requestPlacementHint(prev) : prev))
                }
                onRevealFallback={() =>
                  setGame((prev) => (prev ? applySolutionFallbackHint(prev) : prev))
                }
                onDismiss={() => setGame((prev) => (prev ? dismissHint(prev) : prev))}
              />
            ) : null}

            {game.status === 'won' ? (
              <WinPanel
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
            ) : (
              <Keypad
                game={game}
                onPressDigit={(digit) =>
                  setGame((prev) => (prev ? pressDigit(prev, digit) : prev))
                }
                onUndo={() => setGame((prev) => (prev ? undo(prev) : prev))}
                onRedo={() => setGame((prev) => (prev ? redo(prev) : prev))}
                onErase={() =>
                  setGame((prev) =>
                    prev && prev.selectedCell !== null
                      ? eraseCell(prev, prev.selectedCell)
                      : prev,
                  )
                }
                onToggleNotes={() =>
                  setGame((prev) => (prev ? toggleNotesMode(prev) : prev))
                }
                onToggleAllNotes={() =>
                  setGame((prev) => (prev ? toggleAllNotes(prev) : prev))
                }
                onStepHint={() =>
                  setGame((prev) => (prev ? requestStepHint(prev) : prev))
                }
                onPlacementHint={() =>
                  setGame((prev) => (prev ? requestPlacementHint(prev) : prev))
                }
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

      <StatsDialog
        open={openDialog === 'stats'}
        stats={stats}
        todayDateKey={todayDateKey}
        clue17SolvedCount={solvedProgress.clue17.length}
        clue17TotalCount={manifest?.tiers.clue17.count ?? 1000}
        onClose={() => setOpenDialog((cur) => (cur === 'stats' ? null : cur))}
        onResetStats={handleResetStats}
      />

      <SettingsDialog
        open={openDialog === 'settings'}
        settings={settings}
        resolvedTheme={resolvedTheme}
        manifest={manifest}
        appVersion={appVersion}
        canRestart={game !== null}
        onClose={() => setOpenDialog((cur) => (cur === 'settings' ? null : cur))}
        onChangeTheme={handleChangeTheme}
        onChangeErrorMode={handleChangeErrorMode}
        onChangeInputMode={handleChangeInputMode}
        onRestartGame={handleRestartGame}
        onClearCache={() => void handleClearCache()}
        onExportProgress={handleExportProgress}
        onImportProgress={handleImportProgress}
        onGetProgressText={buildCurrentProgressJson}
        onImportProgressText={handleImportProgressText}
      />
    </div>
  );
}
