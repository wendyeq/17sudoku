import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePack } from '../src/core/index.ts';
import {
  DEFAULT_SETTINGS,
  applyActiveHint,
  createGameState,
  fillLegalNotes,
  requestStepHint,
  setInputMode,
  setSelectedCell,
  type GameSettings,
  type PlayerStats,
} from '../src/web/state/game-store.ts';
import {
  KEY_DRILL_STATS,
  KEY_GAME,
  KEY_SETTINGS,
  KEY_SOLVED_V1,
  KEY_STATS,
  serializeGameState,
} from '../src/web/state/persistence.ts';
import { serializeSolvedV1 } from '../src/web/state/solved-bitset.ts';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const DIST_EXT = resolve(REPO_ROOT, 'dist-ext');
const STORE_DIR = resolve(REPO_ROOT, 'store-assets');
const RAW_DIR = resolve(STORE_DIR, '.raw-ui');
const ICON_128 = resolve(REPO_ROOT, 'public-ext/icons/icon-128.png');
const ICON_16 = resolve(REPO_ROOT, 'public-ext/icons/icon-16.png');
const APP_VERSION = (JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }).version;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome',
  'chromium',
].filter((c): c is string => typeof c === 'string' && c.length > 0);

function findChrome(): string {
  for (const bin of CHROME_CANDIDATES) {
    if (bin.startsWith('/') && existsSync(bin)) return bin;
    const probe = spawnSync('which', [bin], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim();
  }
  throw new Error('Google Chrome binary not found. Set CHROME_PATH if installed elsewhere.');
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startStaticServer(rootDir: string): Promise<{ url: string; close: () => void }> {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0]!;
      const rel = reqPath === '/' ? 'sidepanel.html' : reqPath.replace(/^\/+/, '');
      const full = resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !existsSync(full)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      res.end(readFileSync(full));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => server.close(),
      });
    });
  });
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    };
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      ws.onopen = () => res();
      ws.onerror = (e) => rej(e);
    });
    return new CdpClient(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function launchChrome(chromeBin: string): Promise<{ proc: ChildProcess; port: number; userDataDir: string }> {
  const userDataDir = mkdtempSync(join(tmpdir(), '17sudoku-store-cdp-'));
  const port = 9333 + Math.floor(Math.random() * 400);
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return { proc, port, userDataDir };
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error('Chrome CDP failed to start');
}

async function shutdownChrome(proc: ChildProcess, userDataDir: string): Promise<void> {
  const exitPromise = new Promise<void>((res) => {
    if (proc.exitCode !== null || proc.killed) {
      res();
      return;
    }
    proc.once('exit', () => res());
    setTimeout(() => res(), 1500);
  });
  proc.kill('SIGTERM');
  await exitPromise;
  try {
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Ignore macOS temp profile lock cleanup race
  }
}

function buildChromeShimScript(seedLocal: Record<string, unknown>, seedSync: Record<string, unknown>): string {
  return `(() => {
    const localStore = ${JSON.stringify(seedLocal)};
    const syncStore = ${JSON.stringify(seedSync)};
    function makeArea(store) {
      return {
        async get(keys) {
          if (keys == null) return { ...store };
          if (typeof keys === 'string') return keys in store ? { [keys]: store[keys] } : {};
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) if (k in store) out[k] = store[k];
            return out;
          }
          const out = { ...keys };
          for (const k of Object.keys(keys)) if (k in store) out[k] = store[k];
          return out;
        },
        async set(items) { Object.assign(store, items); },
        async remove(keys) {
          for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k];
        }
      };
    }
    window.chrome = {
      runtime: {
        getURL(path) { return new URL(path.replace(/^\\/+/, ''), window.location.origin + '/').href; },
        getManifest() { return { version: ${JSON.stringify(APP_VERSION)} }; }
      },
      storage: {
        local: makeArea(localStore),
        sync: makeArea(syncStore),
        onChanged: { addListener() {}, removeListener() {} }
      }
    };
  })();`;
}

async function captureScenario(
  port: number,
  baseUrl: string,
  opts: {
    name: string;
    width: number;
    height: number;
    seedLocal: Record<string, unknown>;
    seedSync: Record<string, unknown>;
    afterLoadJs?: string;
    waitMs?: number;
  },
): Promise<string> {
  const target = await (
    await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
  ).json();
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: buildChromeShimScript(opts.seedLocal, opts.seedSync),
    });
    await cdp.send('Page.navigate', { url: `${baseUrl}/sidepanel.html` });
    for (let i = 0; i < 40; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('[role="gridcell"]').length`,
        returnByValue: true,
      });
      if (check?.result?.value === 81) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 250));
    if (opts.afterLoadJs) {
      await cdp.send('Runtime.evaluate', { expression: opts.afterLoadJs, awaitPromise: true });
      await new Promise((r) => setTimeout(r, opts.waitMs ?? 350));
    }
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const outPath = join(RAW_DIR, `${opts.name}.png`);
    writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
    console.log(`  Captured UI: ${opts.name}.png (${opts.width}x${opts.height} @2x)`);
    return outPath;
  } finally {
    cdp.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`, { method: 'PUT' }).catch(() => {});
  }
}

function generateDailyDates(): string[] {
  // 21-day best streak (Oct 28 .. Nov 17) + 3 extra days + 12-day current streak (Dec 5 .. Dec 16) = 36 completed dates
  const dates: string[] = [];
  const pushRange = (startIso: string, count: number) => {
    const base = new Date(`${startIso}T12:00:00Z`);
    for (let i = 0; i < count; i++) {
      const d = new Date(base.getTime() + i * 86400_000);
      dates.push(d.toISOString().slice(0, 10));
    }
  };
  pushRange('2026-10-28', 21);
  pushRange('2026-11-22', 3);
  pushRange('2026-12-05', 12);
  return dates;
}

async function captureAllRealUi(chromeBin: string): Promise<void> {
  mkdirSync(RAW_DIR, { recursive: true });
  const mediumEntries = decodePack(readFileSync(join(DIST_EXT, 'packs/medium.txt'), 'utf8'));
  const hardEntries = decodePack(readFileSync(join(DIST_EXT, 'packs/hard.txt'), 'utf8'));
  const clue17Entries = decodePack(readFileSync(join(DIST_EXT, 'packs/clue17.txt'), 'utf8'));

  // 1) Active Eye-Care board
  let stActive = createGameState(
    mediumEntries[2]!,
    { kind: 'pack', tier: 'medium', puzzleIndex: 2 },
    { settings: DEFAULT_SETTINGS },
  );
  for (let i = 0; i < 12; i++) {
    stActive = requestStepHint(stActive);
    stActive = applyActiveHint(stActive);
  }
  let highlightCell = 40;
  for (let c = 0; c < 81; c++) {
    if (stActive.grid[c] === 7) {
      highlightCell = c;
      break;
    }
  }
  stActive = { ...setSelectedCell(stActive, highlightCell), elapsedSec: 222, hintsUsed: 0, mistakes: 0 };

  // 2) Step-by-step logical hint board (Locked Candidates Pointing: Box 5 locks Row 4, 2 focus + 4 elims)
  let stHint = createGameState(
    mediumEntries[0]!,
    { kind: 'pack', tier: 'medium', puzzleIndex: 0 },
    { settings: DEFAULT_SETTINGS },
  );
  for (let i = 0; i < 4; i++) {
    stHint = requestStepHint(stHint);
    stHint = applyActiveHint(stHint);
  }
  stHint = { ...fillLegalNotes(stHint), elapsedSec: 318, hintsUsed: 0, mistakes: 0 };

  // 3) Classic 17-clue puzzle with Digit-First locked + clean notes
  let stClue17 = createGameState(
    clue17Entries[0]!,
    { kind: 'pack', tier: 'clue17', puzzleIndex: 0 },
    { settings: DEFAULT_SETTINGS },
  );
  for (let i = 0; i < 5; i++) {
    stClue17 = requestStepHint(stClue17);
    stClue17 = applyActiveHint(stClue17);
  }
  stClue17 = fillLegalNotes(stClue17);
  stClue17 = setInputMode(stClue17, 'digit-first');
  stClue17 = { ...stClue17, activeDigit: 7, elapsedSec: 465, hintsUsed: 0, mistakes: 0 };

  // 4) Hard puzzle for Dark theme showcase
  let stDark = createGameState(
    hardEntries[1]!,
    { kind: 'pack', tier: 'hard', puzzleIndex: 1 },
    { settings: DEFAULT_SETTINGS },
  );
  for (let i = 0; i < 14; i++) {
    stDark = requestStepHint(stDark);
    stDark = applyActiveHint(stDark);
  }
  let darkHighlight = 31;
  for (let c = 0; c < 81; c++) {
    if (stDark.grid[c] === 5) {
      darkHighlight = c;
      break;
    }
  }
  stDark = { ...setSelectedCell(stDark, darkHighlight), elapsedSec: 412, hintsUsed: 0, mistakes: 0 };

  const demoStats: PlayerStats = {
    tiers: {
      easy: { completedCount: 36, bestTimeSec: 164, totalTimeSec: 8420, mistakeFreeCount: 34, noHintCount: 33 },
      medium: { completedCount: 28, bestTimeSec: 278, totalTimeSec: 10960, mistakeFreeCount: 25, noHintCount: 22 },
      hard: { completedCount: 19, bestTimeSec: 452, totalTimeSec: 11840, mistakeFreeCount: 15, noHintCount: 12 },
      clue17: { completedCount: 11, bestTimeSec: 615, totalTimeSec: 8910, mistakeFreeCount: 9, noHintCount: 7 },
    },
    daily: {
      completedDates: generateDailyDates(),
      currentStreak: 12,
      bestStreak: 21,
      totalCompleted: 36,
    },
  };

  const demoSolvedV1 = serializeSolvedV1({
    clue17: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  });

  const demoDrillStats = {
    todayDateKey: '2026-12-16',
    todaySolved: 6,
    currentStreak: 4,
    bestStreak: 9,
    totalSolved: 28,
    firstTrySolved: 23,
  };

  const makeSettings = (
    theme: GameSettings['theme'],
    inputMode: GameSettings['inputMode'] = 'cell-first',
    extra: Partial<GameSettings> = {},
  ): GameSettings => ({
    ...DEFAULT_SETTINGS,
    theme,
    inputMode,
    soundEnabled: true,
    ...extra,
  });

  const server = await startStaticServer(DIST_EXT);
  const { proc, port, userDataDir } = await launchChrome(chromeBin);
  try {
    await captureScenario(port, server.url, {
      name: 'panel-eyecare-active',
      width: 400,
      height: 706,
      seedLocal: { [KEY_GAME]: serializeGameState(stActive), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('eyecare'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
    });

    // Exact height (704px) fits Header + Full Board + Full HintBanner cleanly with zero half-clipped keypad!
    await captureScenario(port, server.url, {
      name: 'panel-hint-step',
      width: 400,
      height: 704,
      seedLocal: { [KEY_GAME]: serializeGameState(stHint), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: {
        [KEY_SETTINGS]: makeSettings('eyecare', 'cell-first', { hintStyle: 'classic' }),
        [KEY_STATS]: demoStats,
        [KEY_SOLVED_V1]: demoSolvedV1,
      },
      afterLoadJs: `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('提示一步'));
        btn?.click();
      })()`,
      waitMs: 450,
    });

    await captureScenario(port, server.url, {
      name: 'panel-clue17-notes',
      width: 400,
      height: 706,
      seedLocal: { [KEY_GAME]: serializeGameState(stClue17), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('light', 'digit-first'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
    });

    await captureScenario(port, server.url, {
      name: 'panel-dark-active',
      width: 400,
      height: 706,
      seedLocal: { [KEY_GAME]: serializeGameState(stDark), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('dark'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
    });

    await captureScenario(port, server.url, {
      name: 'panel-dark-dojo',
      width: 400,
      height: 706,
      seedLocal: { [KEY_GAME]: serializeGameState(stDark), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('dark'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
      afterLoadJs: `(async () => {
        const btn = document.querySelector('button[aria-label="双值格反证道场"]');
        btn?.click();
        for (let i = 0; i < 40; i++) {
          if (document.body.textContent?.includes('道场 #')) break;
          await new Promise(r => setTimeout(r, 100));
        }
      })()`,
      waitMs: 400,
    });

    await captureScenario(port, server.url, {
      name: 'panel-light-active',
      width: 400,
      height: 706,
      seedLocal: { [KEY_GAME]: serializeGameState(stActive), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('light'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
    });

    // StatsDialog showing Daily Check-in Calendar + Streaks + Tier cards cleanly
    await captureScenario(port, server.url, {
      name: 'panel-stats-dialog',
      width: 400,
      height: 824,
      seedLocal: { [KEY_GAME]: serializeGameState(stActive), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('eyecare'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
      afterLoadJs: `(() => {
        document.querySelector('button[aria-label="通关统计"]')?.click();
      })()`,
      waitMs: 400,
    });

    // SettingsDialog scrolled cleanly to align "提示风格" & "按键音效" & "进度备份与迁移"
    await captureScenario(port, server.url, {
      name: 'panel-settings-dialog',
      width: 400,
      height: 786,
      seedLocal: { [KEY_GAME]: serializeGameState(stDark), [KEY_DRILL_STATS]: demoDrillStats },
      seedSync: { [KEY_SETTINGS]: makeSettings('dark'), [KEY_STATS]: demoStats, [KEY_SOLVED_V1]: demoSolvedV1 },
      afterLoadJs: `(() => {
        document.querySelector('button[aria-label="偏好设置"]')?.click();
        setTimeout(() => {
          const dialog = document.querySelector('dialog[open]');
          if (!dialog) return;
          const scroller = Array.from(dialog.querySelectorAll('*')).find(el => el.scrollHeight > el.clientHeight);
          if (!scroller) return;
          const targetGroup = Array.from(scroller.children).find(el => el.textContent?.includes('提示风格'));
          if (targetGroup instanceof HTMLElement) {
            scroller.scrollTop = Math.max(0, targetGroup.offsetTop - 8);
          } else {
            scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
          }
        }, 120);
      })()`,
      waitMs: 420,
    });
  } finally {
    await shutdownChrome(proc, userDataDir);
    server.close();
  }
}

const SHARED_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
`;

function renderCanvasToRgb24Png(
  chromeBin: string,
  html: string,
  width: number,
  height: number,
  outPath: string,
  workDir: string,
): void {
  const htmlPath = join(workDir, `slide-${Date.now()}-${Math.random().toString(16).slice(2)}.html`);
  const tmpPng = join(workDir, `slide-raw-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);
  writeFileSync(htmlPath, html, 'utf8');

  const res = spawnSync(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      `--window-size=${width},${height}`,
      '--force-device-scale-factor=2',
      `--screenshot=${tmpPng}`,
      `file://${htmlPath}`,
    ],
    { stdio: 'pipe' },
  );
  if (res.status !== 0) {
    throw new Error(`Chrome render failed for ${outPath}: ${res.stderr?.toString('utf8')}`);
  }

  // Downsample 2x -> exact 1x dimensions and strip alpha channel to strict 24-bit RGB PNG (CWS requirement)
  const py = `
import sys
from PIL import Image
src, dst, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src).convert("RGB")
if im.size != (w, h):
    im = im.resize((w, h), Image.Resampling.LANCZOS)
im.save(dst, format="PNG", optimize=True)
`;
  const pyRes = spawnSync('python3', ['-c', py, tmpPng, outPath, String(width), String(height)], {
    encoding: 'utf8',
  });
  if (pyRes.status !== 0) {
    throw new Error(`RGB24 conversion failed for ${outPath}: ${pyRes.stderr}`);
  }
}

function buildSlide01Html(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1280px; height: 800px;
    background:
      radial-gradient(circle at 82% 24%, rgba(39, 110, 87, 0.10), transparent 48%),
      radial-gradient(circle at 14% 86%, rgba(235, 193, 102, 0.18), transparent 44%),
      linear-gradient(135deg, #f5f1e6 0%, #eae3d1 100%);
    color: #21201a;
    display: flex;
    align-items: center;
    padding: 46px 52px;
    gap: 44px;
    position: relative;
  }
  .left {
    width: 454px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .brand-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    align-self: flex-start;
    padding: 7px 14px 7px 8px;
    background: rgba(255, 253, 247, 0.86);
    border: 1px solid rgba(39, 110, 87, 0.18);
    border-radius: 999px;
    box-shadow: 0 4px 14px rgba(30, 35, 28, 0.06);
  }
  .brand-pill img { width: 28px; height: 28px; border-radius: 7px; }
  .brand-pill span { font-size: 14px; font-weight: 700; color: #1d5744; letter-spacing: 0.01em; }
  h1 {
    font-size: 46px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #1f1e18;
  }
  h1 .accent { color: #1f634d; }
  .sub {
    font-size: 18px;
    line-height: 1.6;
    color: #544e3f;
    font-weight: 400;
  }
  .highlights {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 6px;
  }
  .hl-item {
    display: flex;
    align-items: center;
    gap: 12px;
    background: rgba(253, 251, 245, 0.85);
    border: 1px solid rgba(180, 170, 146, 0.42);
    border-radius: 14px;
    padding: 13px 16px;
    box-shadow: 0 4px 12px rgba(24, 24, 18, 0.04);
  }
  .hl-dot {
    width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0;
    background: #276e57;
    box-shadow: 0 0 0 4px rgba(39, 110, 87, 0.14);
  }
  .hl-text { font-size: 15.5px; font-weight: 600; color: #2b2921; }

  /* Realistic Chrome Browser Window with Side Panel */
  .browser {
    flex: 1;
    height: 690px;
    background: #ffffff;
    border-radius: 18px;
    border: 1px solid rgba(35, 38, 34, 0.14);
    box-shadow: 0 28px 64px rgba(28, 32, 24, 0.18), 0 4px 14px rgba(28, 32, 24, 0.06);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .chrome-tabs {
    height: 36px;
    background: #dee1e6;
    display: flex;
    align-items: flex-end;
    padding: 0 14px;
    gap: 14px;
  }
  .lights {
    display: flex; gap: 7px; align-items: center; height: 36px; margin-right: 4px;
  }
  .lights i { width: 11px; height: 11px; border-radius: 50%; display: block; }
  .lights .r { background: #ff5f57; }
  .lights .y { background: #febc2e; }
  .lights .g { background: #28c840; }
  .tab-active {
    height: 29px;
    background: #ffffff;
    border-radius: 9px 9px 0 0;
    padding: 0 14px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    font-weight: 500;
    color: #3c4043;
    min-width: 170px;
  }
  .tab-dot { width: 8px; height: 8px; border-radius: 50%; background: #276e57; opacity: 0.7; }
  .chrome-nav {
    height: 40px;
    background: #ffffff;
    border-bottom: 1px solid #e5e7eb;
    display: flex;
    align-items: center;
    padding: 0 12px;
    gap: 10px;
  }
  .nav-btns { display: flex; gap: 8px; color: #8c9197; font-size: 13px; padding: 0 4px; }
  .omnibox {
    flex: 1;
    height: 26px;
    background: #f1f3f4;
    border-radius: 999px;
    display: flex;
    align-items: center;
    padding: 0 14px;
    font-size: 12px;
    color: #5f6368;
  }
  .toolbar-actions {
    display: flex; align-items: center; gap: 8px; padding-left: 4px;
  }
  .ext-active-btn {
    width: 28px; height: 28px; border-radius: 8px;
    background: rgba(39, 110, 87, 0.14);
    border: 1.5px solid #276e57;
    display: flex; align-items: center; justify-content: center;
    box-shadow: 0 0 0 3px rgba(39, 110, 87, 0.12);
  }
  .ext-active-btn img { width: 18px; height: 18px; display: block; }
  .tb-stub { width: 16px; height: 16px; border-radius: 4px; background: #dadce0; }

  .browser-body {
    flex: 1;
    display: flex;
    min-height: 0;
    background: #f8f9fa;
  }
  /* Calm reading webpage on the left */
  .webpage {
    flex: 1;
    background: #ffffff;
    padding: 28px 26px;
    border-right: 1px solid #e2e5e9;
    display: flex;
    flex-direction: column;
    gap: 16px;
    overflow: hidden;
  }
  .wp-kicker {
    font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #276e57;
    text-transform: uppercase;
  }
  .wp-title {
    font-size: 21px; font-weight: 700; line-height: 1.35; color: #202124;
  }
  .wp-meta {
    font-size: 11.5px; color: #80868b; padding-bottom: 12px; border-bottom: 1px solid #f0f1f3;
  }
  .wp-p {
    font-size: 13px; line-height: 1.8; color: #4b5056;
  }
  .wp-quote {
    background: #f7f5ee;
    border-left: 3px solid #276e57;
    padding: 12px 14px;
    border-radius: 0 10px 10px 0;
    font-size: 12.5px;
    line-height: 1.65;
    color: #3c403a;
  }
  .wp-skeleton {
    display: flex; flex-direction: column; gap: 9px; margin-top: 4px; opacity: 0.45;
  }
  .wp-line { height: 9px; border-radius: 5px; background: #dfe3e8; }

  /* Authentic Chrome Side Panel on the right */
  .sidepanel {
    width: 374px;
    flex-shrink: 0;
    background: #ede8d9;
    display: flex;
    flex-direction: column;
  }
  .sp-chrome-head {
    height: 36px;
    background: #f6f7f8;
    border-bottom: 1px solid #e2e5e9;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .sp-title-group {
    display: flex; align-items: center; gap: 7px;
    font-size: 12px; font-weight: 600; color: #202124;
  }
  .sp-title-group img { width: 16px; height: 16px; }
  .sp-close { font-size: 15px; color: #5f6368; }
  .sp-content {
    flex: 1;
    overflow: hidden;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    background: #ede8d9;
  }
  .sp-content img {
    width: 374px;
    height: auto;
    display: block;
  }
  </style></head><body>
    <div class="left">
      <div class="brand-pill">
        <img src="file://${ICON_128}" />
        <span>17 Sudoku · 纯逻辑数独</span>
      </div>
      <h1>浏览网页间隙<br/><span class="accent">侧边栏秒开一局</span></h1>
      <p class="sub">点击工具栏图标即开即玩，不跳转标签、不遮挡正文；切走页面自动暂停计时并保存盘面。</p>
      <div class="highlights">
        <div class="hl-item"><span class="hl-dot"></span><span class="hl-text">伴随式浏览器侧边栏，随手打开随手收起</span></div>
        <div class="hl-item"><span class="hl-dot"></span><span class="hl-text">内置 4,000 道纯逻辑题库 + 双值格反证道场</span></div>
        <div class="hl-item"><span class="hl-dot"></span><span class="hl-text">护眼 / 暗黑 / 亮色三套主题 + NES 8-bit 合成音效</span></div>
      </div>
    </div>

    <div class="browser">
      <div class="chrome-tabs">
        <div class="lights"><i class="r"></i><i class="y"></i><i class="g"></i></div>
        <div class="tab-active"><span class="tab-dot"></span><span>逻辑之美 · 为什么 17 是数独的下限</span></div>
      </div>
      <div class="chrome-nav">
        <div class="nav-btns"><span>←</span><span>→</span><span>↻</span></div>
        <div class="omnibox">https://reading.example/sudoku-17-clues</div>
        <div class="toolbar-actions">
          <div class="tb-stub"></div>
          <div class="ext-active-btn"><img src="file://${ICON_16}" /></div>
          <div class="tb-stub"></div>
        </div>
      </div>
      <div class="browser-body">
        <div class="webpage">
          <div class="wp-kicker">数学随笔 · 组合逻辑</div>
          <div class="wp-title">为什么 17 是经典 9×9 数独唯一解的最少提示数？</div>
          <div class="wp-meta">阅读约 4 分钟 · 离线专栏</div>
          <p class="wp-p">2012 年，数学家 Gary McGuire 团队通过大规模计算证明：在标准 9×9 数独盘面中，不存在仅有 16 个初始提示数字却拥有唯一解的题目。</p>
          <div class="wp-quote">「17 提示数独，是数学严密性与极简美感交汇的边界——每一个已知数字都不可或缺。」</div>
          <p class="wp-p">打开浏览器右侧边栏，在阅读或工作间隙，用纯粹的区块排除、数对与链式逻辑完成一局无需猜测的推理。</p>
          <div class="wp-skeleton">
            <div class="wp-line" style="width:94%"></div>
            <div class="wp-line" style="width:86%"></div>
            <div class="wp-line" style="width:91%"></div>
            <div class="wp-line" style="width:72%"></div>
          </div>
        </div>
        <div class="sidepanel">
          <div class="sp-chrome-head">
            <div class="sp-title-group"><img src="file://${ICON_16}" /><span>17 Sudoku · 纯逻辑数独</span></div>
            <span class="sp-close">×</span>
          </div>
          <div class="sp-content">
            <img src="file://${RAW_DIR}/panel-eyecare-active.png" />
          </div>
        </div>
      </div>
    </div>
  </body></html>`;
}

function buildSlide02Html(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1280px; height: 800px;
    background:
      radial-gradient(circle at 75% 42%, rgba(109, 71, 194, 0.10), transparent 46%),
      radial-gradient(circle at 20% 82%, rgba(39, 110, 87, 0.10), transparent 45%),
      linear-gradient(135deg, #f7f3e8 0%, #ebe4d2 100%);
    color: #21201a;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 44px 66px;
    gap: 54px;
  }
  .left {
    width: 530px;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .pill {
    align-self: flex-start;
    padding: 7px 14px;
    border-radius: 999px;
    background: #ece3f9;
    color: #5b37ad;
    font-size: 13.5px;
    font-weight: 700;
    border: 1px solid rgba(109, 71, 194, 0.22);
  }
  h1 {
    font-size: 46px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #1f1e18;
  }
  h1 .accent { color: #1f634d; }
  .sub {
    font-size: 18px;
    line-height: 1.62;
    color: #544e3f;
  }
  .legend-list {
    display: flex;
    flex-direction: column;
    gap: 13px;
    margin-top: 6px;
  }
  .legend {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 15px 18px;
    border-radius: 16px;
    background: rgba(255, 253, 248, 0.9);
    border: 1px solid rgba(180, 170, 146, 0.42);
    box-shadow: 0 6px 18px rgba(24, 24, 18, 0.045);
  }
  .swatch {
    width: 34px; height: 34px; border-radius: 10px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    font-size: 14px; font-weight: 800;
  }
  .sw-purple { background: #eae2f8; border: 2px solid #6d47c2; color: #5b37ad; }
  .sw-red { background: #f5d6d6; border: 2px solid #c6362f; color: #a52828; }
  .sw-green { background: #d4ecd9; border: 2px solid #227147; color: #1d643e; }
  .leg-title { font-size: 16px; font-weight: 700; color: #222019; margin-bottom: 2px; }
  .leg-desc { font-size: 13.5px; color: #645d4d; line-height: 1.45; }

  .stage {
    flex: 1;
    display: flex;
    justify-content: center;
    align-items: center;
    position: relative;
  }
  .panel-frame {
    width: 408px;
    height: 718px;
    border-radius: 22px;
    overflow: hidden;
    background: #ede8d9;
    border: 1px solid rgba(70, 64, 51, 0.18);
    box-shadow: 0 30px 68px rgba(28, 30, 24, 0.20), 0 6px 18px rgba(28, 30, 24, 0.08);
    display: flex;
    flex-direction: column;
  }
  .panel-frame img {
    width: 408px;
    height: auto;
    display: block;
  }
  .floating-tag {
    position: absolute;
    right: 6px;
    bottom: 66px;
    background: #1c5744;
    color: #faf7ee;
    padding: 10px 16px;
    border-radius: 14px;
    font-size: 13.5px;
    font-weight: 700;
    box-shadow: 0 12px 28px rgba(22, 68, 52, 0.34);
    border: 1px solid rgba(255, 255, 255, 0.16);
  }
  </style></head><body>
    <div class="left">
      <div class="pill">真 · 逐步逻辑教学 · L1–L10 + 因果反证链</div>
      <h1>不止直接给答案<br/><span class="accent">更教你下一步推理</span></h1>
      <p class="sub">卡壳时点击「提示一步」，支持双值格因果反证链与 L1–L10 经典技巧，直接在棋盘高亮拆解完整逻辑。</p>
      <div class="legend-list">
        <div class="legend">
          <div class="swatch sw-purple">焦</div>
          <div>
            <div class="leg-title">紫色 · 关键推导格</div>
            <div class="leg-desc">锁定当前技巧的宫、行、列核心格，一眼看清触发条件</div>
          </div>
        </div>
        <div class="legend">
          <div class="swatch sw-red">消</div>
          <div>
            <div class="leg-title">红色 · 逻辑消元格</div>
            <div class="leg-desc">精准划去可排除的冗余候选数，支持一键「应用消元」</div>
          </div>
        </div>
        <div class="legend">
          <div class="swatch sw-green">落</div>
          <div>
            <div class="leg-title">绿色 · 直达落子格</div>
            <div class="leg-desc">想更快推进？点击「直达落子」直接推演到下一个确定数字</div>
          </div>
        </div>
      </div>
    </div>
    <div class="stage">
      <div class="panel-frame">
        <img src="file://${RAW_DIR}/panel-hint-step.png" />
      </div>
    </div>
  </body></html>`;
}

function buildSlide03Html(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1280px; height: 800px;
    background:
      radial-gradient(circle at 78% 25%, rgba(29, 95, 209, 0.10), transparent 46%),
      radial-gradient(circle at 18% 85%, rgba(253, 224, 141, 0.24), transparent 44%),
      linear-gradient(135deg, #f5f7fa 0%, #e9eef5 100%);
    color: #171d26;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 44px 66px;
    gap: 54px;
  }
  .left {
    width: 540px;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .pill {
    align-self: flex-start;
    padding: 7px 14px;
    border-radius: 999px;
    background: #e6f0ff;
    color: #1649a8;
    font-size: 13.5px;
    font-weight: 700;
    border: 1px solid rgba(29, 95, 209, 0.20);
  }
  h1 {
    font-size: 46px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #141b24;
  }
  h1 .accent { color: #1d5fd1; }
  .sub {
    font-size: 18px;
    line-height: 1.62;
    color: #4f5c6e;
  }
  .cards-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin-top: 6px;
  }
  .mcard {
    background: rgba(255, 255, 255, 0.92);
    border: 1px solid rgba(185, 194, 210, 0.55);
    border-radius: 16px;
    padding: 18px 18px;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.05);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mcard-num {
    font-size: 24px;
    font-weight: 800;
    color: #1d5fd1;
    letter-spacing: -0.02em;
  }
  .mcard-num.amber { color: #9a5b04; }
  .mcard-title { font-size: 15px; font-weight: 700; color: #19212c; }
  .mcard-desc { font-size: 13px; color: #5b6778; line-height: 1.48; }

  .stage {
    flex: 1;
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .panel-frame {
    width: 404px;
    height: 712px;
    border-radius: 22px;
    overflow: hidden;
    background: #f5f5f2;
    border: 1px solid rgba(23, 29, 38, 0.14);
    box-shadow: 0 30px 68px rgba(15, 23, 42, 0.18), 0 6px 16px rgba(15, 23, 42, 0.06);
  }
  .panel-frame img {
    width: 404px;
    height: auto;
    display: block;
  }
  </style></head><body>
    <div class="left">
      <div class="pill">4 档分级 · 全纯逻辑免猜测</div>
      <h1>4,000 道精选棋局<br/><span class="accent">内置经典 17 提示</span></h1>
      <p class="sub">入门、进阶、困难与理论下限「17 提示」全覆盖，配合双模式高效输入与智能候选数笔记，落子如飞。</p>
      <div class="cards-grid">
        <div class="mcard">
          <div class="mcard-num">4,000 题</div>
          <div class="mcard-title">本地离线精选库</div>
          <div class="mcard-desc">每档 1,000 道独立编号题，自动去重不撞题</div>
        </div>
        <div class="mcard">
          <div class="mcard-num amber">17 提示</div>
          <div class="mcard-title">数独理论下限挑战</div>
          <div class="mcard-desc">仅给 17 个已知数的经典唯一解高难棋局</div>
        </div>
        <div class="mcard">
          <div class="mcard-num">双模式</div>
          <div class="mcard-title">先选格 / 先锁数</div>
          <div class="mcard-desc">锁定数字后连点多个空格，自动高亮同数候选</div>
        </div>
        <div class="mcard">
          <div class="mcard-num">一键候选</div>
          <div class="mcard-title">智能笔记自动清理</div>
          <div class="mcard-desc">填数时自动划除同行、同列、同宫冲突笔记</div>
        </div>
      </div>
    </div>
    <div class="stage">
      <div class="panel-frame">
        <img src="file://${RAW_DIR}/panel-clue17-notes.png" />
      </div>
    </div>
  </body></html>`;
}

function buildSlide04Html(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1280px; height: 800px;
    background:
      radial-gradient(circle at 50% 100%, rgba(39, 110, 87, 0.12), transparent 55%),
      linear-gradient(180deg, #f5f1e6 0%, #e7dfcc 100%);
    color: #21201a;
    padding: 36px 56px 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .top {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 28px;
  }
  h1 {
    font-size: 40px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #1f1e18;
  }
  h1 .accent { color: #1f634d; }
  .sub {
    font-size: 16.5px;
    color: #544e3f;
    margin-top: 8px;
  }
  .theme-pills {
    display: flex;
    gap: 10px;
    flex-shrink: 0;
    padding-bottom: 4px;
  }
  .tp {
    display: inline-flex; align-items: center; gap: 7px;
    padding: 8px 14px; border-radius: 999px;
    background: rgba(255, 253, 248, 0.9);
    border: 1px solid rgba(160, 150, 128, 0.4);
    font-size: 13.5px; font-weight: 700; color: #2b2921;
    box-shadow: 0 4px 12px rgba(24, 24, 18, 0.05);
  }
  .sw { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.16); }
  .sw-eye { background: linear-gradient(135deg, #faf7ee 50%, #276e57 50%); }
  .sw-dark { background: linear-gradient(135deg, #151c28 50%, #5ba4ff 50%); }
  .sw-light { background: linear-gradient(135deg, #ffffff 50%, #1d5fd1 50%); }

  .trio-stage {
    flex: 1;
    position: relative;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 26px;
    padding-top: 8px;
  }
  .shot-card {
    border-radius: 20px 20px 0 0;
    overflow: hidden;
    box-shadow: 0 24px 56px rgba(24, 28, 22, 0.22), 0 4px 14px rgba(24, 28, 22, 0.08);
    border: 1px solid rgba(30, 34, 28, 0.16);
    border-bottom: none;
    position: relative;
  }
  .shot-side {
    width: 348px;
    height: 616px;
    margin-top: 26px;
  }
  .shot-center {
    width: 392px;
    height: 642px;
    z-index: 3;
    border: 2px solid rgba(39, 110, 87, 0.35);
    border-bottom: none;
    box-shadow: 0 30px 72px rgba(20, 42, 34, 0.28);
  }
  .shot-card img {
    width: 100%;
    height: auto;
    display: block;
  }
  .cap {
    position: absolute;
    bottom: 18px;
    left: 50%;
    transform: translateX(-50%);
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 700;
    white-space: nowrap;
    backdrop-filter: blur(8px);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.16);
  }
  .cap-light { background: rgba(255, 255, 255, 0.92); color: #1649a8; border: 1px solid rgba(29,95,209,0.2); }
  .cap-dark { background: rgba(18, 25, 37, 0.92); color: #9bc8ff; border: 1px solid rgba(91,164,255,0.28); }
  </style></head><body>
    <div class="top">
      <div>
        <h1>三套主题、<span class="accent">每日月历与反证道场</span></h1>
        <p class="sub">自动跟随系统在护眼暖纸与暗黑间切换，记录每日打卡月历与连胜，内置残局反证道场专项训练。</p>
      </div>
      <div class="theme-pills">
        <div class="tp"><span class="sw sw-eye"></span>护眼暖纸</div>
        <div class="tp"><span class="sw sw-dark"></span>低眩光暗黑</div>
        <div class="tp"><span class="sw sw-light"></span>经典亮色</div>
      </div>
    </div>

    <div class="trio-stage">
      <div class="shot-card shot-side">
        <img src="file://${RAW_DIR}/panel-light-active.png" />
      </div>
      <div class="shot-card shot-center">
        <img src="file://${RAW_DIR}/panel-stats-dialog.png" />
      </div>
      <div class="shot-card shot-side">
        <img src="file://${RAW_DIR}/panel-dark-dojo.png" />
      </div>
    </div>
  </body></html>`;
}

function buildSlide05Html(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1280px; height: 800px;
    background:
      radial-gradient(circle at 80% 25%, rgba(91, 164, 255, 0.14), transparent 45%),
      radial-gradient(circle at 18% 82%, rgba(52, 211, 153, 0.11), transparent 46%),
      linear-gradient(135deg, #0d131d 0%, #151e2d 100%);
    color: #edf2fa;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 44px 66px;
    gap: 54px;
  }
  .left {
    width: 546px;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .pill {
    align-self: flex-start;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(52, 211, 153, 0.14);
    color: #6ee7b7;
    font-size: 13.5px;
    font-weight: 700;
    border: 1px solid rgba(52, 211, 153, 0.28);
  }
  h1 {
    font-size: 46px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #f4f7fc;
  }
  h1 .accent { color: #79b6ff; }
  .sub {
    font-size: 18px;
    line-height: 1.62;
    color: #9fb0c8;
  }
  .trust-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
    margin-top: 6px;
  }
  .tcard {
    background: rgba(25, 34, 49, 0.85);
    border: 1px solid rgba(118, 138, 168, 0.26);
    border-radius: 16px;
    padding: 18px 18px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .tcard-kicker {
    font-size: 12px;
    font-weight: 700;
    color: #6ee7b7;
    letter-spacing: 0.04em;
  }
  .tcard-kicker.blue { color: #79b6ff; }
  .tcard-title { font-size: 16px; font-weight: 700; color: #f1f5fb; }
  .tcard-desc { font-size: 13px; color: #96a7bf; line-height: 1.48; }

  .stage {
    flex: 1;
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .panel-frame {
    width: 378px;
    height: 742px;
    border-radius: 22px;
    overflow: hidden;
    background: #0f141d;
    border: 1px solid rgba(142, 161, 190, 0.25);
    box-shadow: 0 32px 72px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.05);
  }
  .panel-frame img {
    width: 378px;
    height: auto;
    display: block;
  }
  </style></head><body>
    <div class="left">
      <div class="pill">极简权限 · 纯净离线</div>
      <h1>100% 离线畅玩<br/><span class="accent">零广告、零数据追踪</span></h1>
      <p class="sub">绝不读取或修改你访问的任何网页；内置全键盘快捷键与 JSON 进度备份导入导出，长久安心陪伴。</p>
      <div class="trust-grid">
        <div class="tcard">
          <div class="tcard-kicker">最小权限原则</div>
          <div class="tcard-title">不碰任何网页内容</div>
          <div class="tcard-desc">仅申请 sidePanel 与 storage，零网页注入脚本</div>
        </div>
        <div class="tcard">
          <div class="tcard-kicker blue">全链路离线</div>
          <div class="tcard-title">零网络请求零广告</div>
          <div class="tcard-desc">题库经 SHA-256 校验，断网照常推理与提示</div>
        </div>
        <div class="tcard">
          <div class="tcard-kicker blue">JSON 备份迁移</div>
          <div class="tcard-title">一键导出无损合并</div>
          <div class="tcard-desc">随时导出备份文件，换机导入自动合并进度</div>
        </div>
        <div class="tcard">
          <div class="tcard-kicker">全键盘 &amp; 8-bit 音效</div>
          <div class="tcard-title">桌面级顺手与清脆反馈</div>
          <div class="tcard-desc">全套快捷键 + 红白机 8-bit 实时合成音效，可随时静音</div>
        </div>
      </div>
    </div>
    <div class="stage">
      <div class="panel-frame">
        <img src="file://${RAW_DIR}/panel-settings-dialog.png" />
      </div>
    </div>
  </body></html>`;
}

function buildPromoSmallHtml(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 440px; height: 280px;
    background:
      radial-gradient(circle at 86% 24%, rgba(243, 207, 134, 0.24), transparent 52%),
      linear-gradient(135deg, #1b5643 0%, #113a2d 100%);
    color: #faf7ee;
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    padding: 26px 26px;
  }
  .left {
    width: 248px;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .icon-row {
    display: flex;
    align-items: center;
    gap: 11px;
  }
  .icon-row img {
    width: 50px; height: 50px;
    filter: drop-shadow(0 6px 14px rgba(0,0,0,0.28));
  }
  .brand-en {
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #fdfbf4;
  }
  .brand-zh {
    font-size: 26px;
    font-weight: 800;
    line-height: 1.18;
    letter-spacing: -0.02em;
    color: #ffffff;
  }
  .tag {
    align-self: flex-start;
    padding: 5px 11px;
    border-radius: 999px;
    background: rgba(243, 207, 134, 0.20);
    border: 1px solid rgba(243, 207, 134, 0.48);
    color: #fae1a5;
    font-size: 12.5px;
    font-weight: 700;
  }
  .preview-board {
    position: absolute;
    right: -34px;
    top: 22px;
    width: 196px;
    border-radius: 14px;
    overflow: hidden;
    transform: rotate(-6deg);
    box-shadow: -10px 18px 34px rgba(6, 20, 15, 0.45);
    border: 2px solid rgba(250, 247, 238, 0.24);
  }
  .preview-board img {
    width: 100%;
    height: auto;
    display: block;
  }
  </style></head><body>
    <div class="left">
      <div class="icon-row">
        <img src="file://${ICON_128}" />
        <span class="brand-en">17 Sudoku</span>
      </div>
      <div class="brand-zh">纯逻辑数独</div>
      <div class="tag">侧边栏 · 4000 离线题库</div>
    </div>
    <div class="preview-board">
      <img src="file://${RAW_DIR}/panel-eyecare-active.png" />
    </div>
  </body></html>`;
}

function buildPromoMarqueeHtml(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><style>
  ${SHARED_CSS}
  body {
    width: 1400px; height: 560px;
    background:
      radial-gradient(circle at 76% 48%, rgba(243, 207, 134, 0.18), transparent 44%),
      radial-gradient(circle at 22% 18%, rgba(71, 168, 134, 0.20), transparent 46%),
      linear-gradient(125deg, #174b3a 0%, #103529 58%, #0d271f 100%);
    color: #faf7ee;
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    padding: 0 92px;
  }
  /* Subtle Sudoku background watermark */
  .bg-grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(250, 247, 238, 0.04) 1px, transparent 1px),
      linear-gradient(90deg, rgba(250, 247, 238, 0.04) 1px, transparent 1px);
    background-size: 70px 70px;
    pointer-events: none;
  }
  .left {
    width: 650px;
    z-index: 3;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .brand-lockup {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .brand-lockup img {
    width: 66px; height: 66px;
    filter: drop-shadow(0 10px 20px rgba(0, 0, 0, 0.28));
  }
  .brand-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .brand-name {
    font-size: 24px;
    font-weight: 800;
    color: #fdfbf4;
    letter-spacing: -0.015em;
  }
  .brand-badge {
    font-size: 13px;
    font-weight: 600;
    color: #b7dfd0;
  }
  h1 {
    font-size: 48px;
    line-height: 1.18;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #ffffff;
  }
  h1 .amber { color: #f6d78e; }
  .sub {
    font-size: 18px;
    line-height: 1.55;
    color: #cde3da;
  }
  .pills {
    display: flex;
    gap: 12px;
    margin-top: 4px;
  }
  .pill {
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(250, 247, 238, 0.11);
    border: 1px solid rgba(250, 247, 238, 0.22);
    font-size: 14px;
    font-weight: 700;
    color: #f7f3e7;
  }

  .right-stage {
    position: absolute;
    right: 68px;
    top: 38px;
    width: 590px;
    height: 520px;
    z-index: 2;
  }
  .card-dark {
    position: absolute;
    right: 0;
    top: 44px;
    width: 318px;
    border-radius: 18px;
    overflow: hidden;
    transform: rotate(4deg);
    border: 1.5px solid rgba(142, 161, 190, 0.28);
    box-shadow: 0 28px 60px rgba(0, 0, 0, 0.45);
  }
  .card-eye {
    position: absolute;
    left: 14px;
    top: 8px;
    width: 334px;
    border-radius: 20px;
    overflow: hidden;
    transform: rotate(-3deg);
    border: 2px solid rgba(250, 247, 238, 0.34);
    box-shadow: 0 32px 70px rgba(6, 20, 15, 0.52);
    z-index: 2;
  }
  .card-dark img, .card-eye img {
    width: 100%;
    height: auto;
    display: block;
  }
  </style></head><body>
    <div class="bg-grid"></div>
    <div class="left">
      <div class="brand-lockup">
        <img src="file://${ICON_128}" />
        <div class="brand-text">
          <span class="brand-name">17 Sudoku · 纯逻辑数独</span>
          <span class="brand-badge">Chrome 浏览器侧边栏扩展</span>
        </div>
      </div>
      <h1>藏在浏览器侧边栏的<br/><span class="amber">纯逻辑极简数独</span></h1>
      <p class="sub">4,000 道离线精选与经典 17 提示题库 · 逐步逻辑提示教学 · 零广告零追踪</p>
      <div class="pills">
        <span class="pill">护眼 / 暗黑 / 亮色</span>
        <span class="pill">每日挑战连胜</span>
        <span class="pill">100% 离线畅玩</span>
      </div>
    </div>
    <div class="right-stage">
      <div class="card-dark"><img src="file://${RAW_DIR}/panel-dark-active.png" /></div>
      <div class="card-eye"><img src="file://${RAW_DIR}/panel-eyecare-active.png" /></div>
    </div>
  </body></html>`;
}

function verifyStoreAssets(expected: readonly { file: string; width: number; height: number; requireNoAlpha: boolean }[]): void {
  const py = `
import os, struct, sys
items = [arg.split(":") for arg in sys.argv[1:]]
ok = True
for path, ew, eh, no_alpha in items:
    ew, eh, no_alpha = int(ew), int(eh), no_alpha == "1"
    with open(path, "rb") as f:
        data = f.read(32)
    assert data[:8] == b"\\x89PNG\\r\\n\\x1a\\n", f"Not PNG: {path}"
    w, h, bit_depth, color_type = struct.unpack(">IIBB", data[16:26])
    size_kb = os.path.getsize(path) / 1024
    # color_type 2 = Truecolor RGB (24-bit, no alpha); 6 = RGBA (32-bit)
    alpha_ok = (color_type == 2) if no_alpha else (color_type in (2, 6))
    dims_ok = (w == ew and h == eh and bit_depth == 8)
    status = "OK" if (dims_ok and alpha_ok) else "FAIL"
    if status != "OK":
        ok = False
    ctype_label = {2: "RGB-24bit (no alpha)", 6: "RGBA-32bit (alpha)"}.get(color_type, str(color_type))
    print(f"  [{status}] {os.path.basename(path):<28} {w}x{h}  {ctype_label:<22} {size_kb:6.1f} KB")
if not ok:
    sys.exit(1)
`;
  const args = expected.map((e) => `${join(STORE_DIR, e.file)}:${e.width}:${e.height}:${e.requireNoAlpha ? '1' : '0'}`);
  const res = spawnSync('python3', ['-c', py, ...args], { encoding: 'utf8' });
  process.stdout.write(res.stdout);
  if (res.status !== 0) {
    process.stderr.write(res.stderr);
    throw new Error('Store asset verification failed!');
  }
}

async function main(): Promise<void> {
  if (!existsSync(join(DIST_EXT, 'sidepanel.html'))) {
    throw new Error('dist-ext/sidepanel.html not found. Run npm run build:ext first.');
  }
  const chromeBin = findChrome();
  mkdirSync(STORE_DIR, { recursive: true });

  console.log('Step 1/3: Capturing real extension UI from dist-ext/ ...');
  await captureAllRealUi(chromeBin);

  console.log('Step 2/3: Composing Chrome Web Store assets (24-bit RGB PNG) ...');
  const workDir = mkdtempSync(join(tmpdir(), '17sudoku-compose-'));
  try {
    const specs: ReadonlyArray<{ file: string; width: number; height: number; html: string }> = [
      { file: '01-sidepanel-hero.png', width: 1280, height: 800, html: buildSlide01Html() },
      { file: '02-logical-hints.png', width: 1280, height: 800, html: buildSlide02Html() },
      { file: '03-puzzles-and-notes.png', width: 1280, height: 800, html: buildSlide03Html() },
      { file: '04-themes-and-daily.png', width: 1280, height: 800, html: buildSlide04Html() },
      { file: '05-offline-privacy.png', width: 1280, height: 800, html: buildSlide05Html() },
      { file: 'promo-small-440x280.png', width: 440, height: 280, html: buildPromoSmallHtml() },
      { file: 'promo-marquee-1400x560.png', width: 1400, height: 560, html: buildPromoMarqueeHtml() },
    ];
    for (const s of specs) {
      renderCanvasToRgb24Png(chromeBin, s.html, s.width, s.height, join(STORE_DIR, s.file), workDir);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    // Remove intermediate raw UI captures after composition
    rmSync(RAW_DIR, { recursive: true, force: true });
  }

  console.log('Step 3/3: Verifying dimensions & PNG color formats ...');
  verifyStoreAssets([
    { file: 'store-icon-128.png', width: 128, height: 128, requireNoAlpha: false },
    { file: '01-sidepanel-hero.png', width: 1280, height: 800, requireNoAlpha: true },
    { file: '02-logical-hints.png', width: 1280, height: 800, requireNoAlpha: true },
    { file: '03-puzzles-and-notes.png', width: 1280, height: 800, requireNoAlpha: true },
    { file: '04-themes-and-daily.png', width: 1280, height: 800, requireNoAlpha: true },
    { file: '05-offline-privacy.png', width: 1280, height: 800, requireNoAlpha: true },
    { file: 'promo-small-440x280.png', width: 440, height: 280, requireNoAlpha: true },
    { file: 'promo-marquee-1400x560.png', width: 1400, height: 560, requireNoAlpha: true },
  ]);
  console.log('✓ All Chrome Web Store visual assets generated and verified!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
