import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZES = [16, 48, 128] as const;
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * Brand Icon — 17 Sudoku · Warm Paper & Forest Green 3x3 Sudoku Tile (Frameless Edition)
 * Matches Eye-Care design tokens (--bg-surface #faf7ee, --accent #276e57, --cell-same-bg #f3cf86).
 */
export const ICON_SVG_MAIN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="paperBg" x1="0" y1="0" x2="0.15" y2="1">
      <stop offset="0%" stop-color="#fdfaf1"/>
      <stop offset="55%" stop-color="#f5eedc"/>
      <stop offset="100%" stop-color="#e7dec6"/>
    </linearGradient>
    <linearGradient id="textGreen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1f634d"/>
      <stop offset="100%" stop-color="#133f31"/>
    </linearGradient>
    <linearGradient id="amberCell" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f8dda1"/>
      <stop offset="100%" stop-color="#e9bd62"/>
    </linearGradient>
    <linearGradient id="sageCell" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#dbede5"/>
      <stop offset="100%" stop-color="#c4dfd3"/>
    </linearGradient>
    <linearGradient id="topSheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="rgba(255,255,255,0.55)"/>
      <stop offset="100%" stop-color="rgba(255,255,255,0)"/>
    </linearGradient>
    <clipPath id="boardClip">
      <rect x="20" y="20" width="472" height="472" rx="108"/>
    </clipPath>
    <filter id="textShadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="5" stdDeviation="4" flood-color="#123d2f" flood-opacity="0.15"/>
    </filter>
  </defs>

  <g clip-path="url(#boardClip)">
    <rect x="20" y="20" width="472" height="472" fill="url(#paperBg)"/>
    <rect x="335" y="20" width="157" height="157" fill="url(#amberCell)" opacity="0.76"/>
    <rect x="20" y="335" width="157" height="157" fill="url(#sageCell)" opacity="0.90"/>
    <rect x="177" y="177" width="158" height="158" fill="#ffffff" opacity="0.40"/>

    <line x1="177" y1="20" x2="177" y2="492" stroke="#c5baa0" stroke-width="4.5"/>
    <line x1="335" y1="20" x2="335" y2="492" stroke="#c5baa0" stroke-width="4.5"/>
    <line x1="20" y1="177" x2="492" y2="177" stroke="#c5baa0" stroke-width="4.5"/>
    <line x1="20" y1="335" x2="492" y2="335" stroke="#c5baa0" stroke-width="4.5"/>

    <rect x="20" y="20" width="472" height="96" fill="url(#topSheen)"/>
  </g>

  <rect x="21.5" y="21.5" width="469" height="469" rx="106.5" fill="none" stroke="rgba(130, 118, 92, 0.34)" stroke-width="3"/>
  <rect x="24.5" y="24.5" width="463" height="463" rx="103.5" fill="none" stroke="rgba(255, 255, 255, 0.55)" stroke-width="2"/>

  <g fill="#8b816a" opacity="0.54">
    <circle cx="86" cy="86" r="5.5"/>
    <circle cx="112" cy="86" r="5.5"/>
    <circle cx="86" cy="112" r="5.5"/>
  </g>

  <text x="248" y="352"
        text-anchor="middle"
        font-family="'Avenir Next', 'Helvetica Neue', -apple-system, sans-serif"
        font-size="272"
        font-weight="700"
        letter-spacing="-11"
        fill="url(#textGreen)"
        filter="url(#textShadow)">17</text>
</svg>`;

/**
 * Tailored 16x16 toolbar icon — higher stroke weight and cleaner silhouette for 16px Chrome toolbar clarity.
 */
export const ICON_SVG_16 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect x="16" y="16" width="480" height="480" rx="104" fill="#f7f1e1" stroke="#b8ac90" stroke-width="22"/>
  <text x="248" y="366"
        text-anchor="middle"
        font-family="'Avenir Next', 'Helvetica Neue', -apple-system, sans-serif"
        font-size="316"
        font-weight="700"
        letter-spacing="-14"
        fill="#164b3a">17</text>
</svg>`;

function findChromeBinary(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'google-chrome',
    'chromium',
  ].filter((c): c is string => typeof c === 'string' && c.length > 0);

  for (const bin of candidates) {
    if (bin.startsWith('/') && existsSync(bin)) return bin;
    const probe = spawnSync('which', [bin], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim();
  }
  return null;
}

function hasPythonPillow(): boolean {
  const res = spawnSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' });
  return res.status === 0;
}

function verifyExistingIcons(outDir: string): boolean {
  for (const size of SIZES) {
    const file = resolve(outDir, `icon-${size}.png`);
    if (!existsSync(file)) return false;
    const buf = readFileSync(file);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return false;
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w !== size || h !== size) return false;
  }
  return true;
}

function renderHtml(
  chrome: string,
  html: string,
  width: number,
  height: number,
  scale: number,
  outPath: string,
  workDir: string,
): void {
  const htmlPath = join(workDir, `render-${Date.now()}-${Math.random().toString(16).slice(2)}.html`);
  writeFileSync(htmlPath, html, 'utf8');
  const res = spawnSync(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--default-background-color=00000000',
      `--window-size=${width},${height}`,
      `--force-device-scale-factor=${scale}`,
      `--screenshot=${outPath}`,
      `file://${htmlPath}`,
    ],
    { stdio: 'pipe' },
  );
  if (res.status !== 0) {
    throw new Error(`Chrome render failed: ${res.stderr?.toString('utf8') || 'unknown error'}`);
  }
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const outDir = resolve(repoRoot, 'public-ext/icons');
  const storeDir = resolve(repoRoot, 'store-assets');
  mkdirSync(outDir, { recursive: true });
  mkdirSync(storeDir, { recursive: true });

  const chrome = findChromeBinary();
  const pillowOk = hasPythonPillow();

  if (!chrome || !pillowOk) {
    if (verifyExistingIcons(outDir)) {
      console.log('Chrome or Python Pillow unavailable; keeping verified prebuilt icons in public-ext/icons/.');
      return;
    }
    throw new Error('Cannot render icons: Google Chrome and Python3 Pillow are required.');
  }

  const workDir = mkdtempSync(join(tmpdir(), '17sudoku-icons-'));
  try {
    const mainRaw = join(workDir, 'main-1024.png');
    const htmlMain = `<!doctype html><html><head><style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:512px;height:512px;background:transparent;overflow:hidden}</style></head><body>${ICON_SVG_MAIN}</body></html>`;
    renderHtml(chrome, htmlMain, 512, 512, 2, mainRaw, workDir);

    const icon16Raw = join(workDir, 'icon16-512.png');
    const html16 = `<!doctype html><html><head><style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:512px;height:512px;background:transparent;overflow:hidden}</style></head><body>${ICON_SVG_16}</body></html>`;
    renderHtml(chrome, html16, 512, 512, 1, icon16Raw, workDir);

    // Chrome Web Store 128x128 icon (official 96x96 artwork + 16px transparent padding + gentle elevation)
    const storeRaw = join(workDir, 'store-256.png');
    const htmlStore = `<!doctype html><html><head><style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:128px;height:128px;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden}img{width:96px;height:96px;display:block;filter:drop-shadow(0 3px 6px rgba(34,30,22,0.14))}</style></head><body><img src="file://${mainRaw}"/></body></html>`;
    renderHtml(chrome, htmlStore, 128, 128, 2, storeRaw, workDir);

    const pyScript = `
import sys
from PIL import Image
main_raw, icon16_raw, store_raw, out_dir, store_dir = sys.argv[1:6]
img = Image.open(main_raw).convert("RGBA")
for sz in (128, 48):
    img.resize((sz, sz), Image.Resampling.LANCZOS).save(f"{out_dir}/icon-{sz}.png", optimize=True)
Image.open(icon16_raw).convert("RGBA").resize((16, 16), Image.Resampling.LANCZOS).save(f"{out_dir}/icon-16.png", optimize=True)
Image.open(store_raw).convert("RGBA").resize((128, 128), Image.Resampling.LANCZOS).save(f"{store_dir}/store-icon-128.png", optimize=True)
`;
    const pyRes = spawnSync('python3', ['-c', pyScript, mainRaw, icon16Raw, storeRaw, outDir, storeDir], {
      encoding: 'utf8',
    });
    if (pyRes.status !== 0) {
      throw new Error(`Icon downsample failed: ${pyRes.stderr}`);
    }

    for (const size of SIZES) {
      const p = resolve(outDir, `icon-${size}.png`);
      console.log(`Generated ${p} (${size}x${size}, ${readFileSync(p).length} bytes)`);
    }
    const storeIconPath = resolve(storeDir, 'store-icon-128.png');
    console.log(`Generated ${storeIconPath} (128x128 CWS safe-padded, ${readFileSync(storeIconPath).length} bytes)`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();
