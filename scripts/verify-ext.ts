import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DIAGONAL_TIERS,
  DIFFICULTY_TIERS,
  decodeDiagonalManifest,
  decodeManifest,
  decodePack,
} from '../src/core/index.ts';

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_UNPACKED_BYTES = 1024 * 1024; // 1 MB
const FORBIDDEN_FILES = new Set([
  '.DS_Store',
  'Thumbs.db',
  '.env',
  'CHROMEWEBSTORE.md',
  'package.json',
]);

interface ManifestShape {
  manifest_version?: unknown;
  name?: unknown;
  version?: unknown;
  description?: unknown;
  permissions?: unknown;
  host_permissions?: unknown;
  content_scripts?: unknown;
  icons?: Record<string, string>;
  action?: {
    default_title?: unknown;
    default_popup?: unknown;
    default_icon?: Record<string, string>;
  };
  side_panel?: {
    default_path?: unknown;
  };
  background?: {
    service_worker?: unknown;
    type?: unknown;
  };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Verification failed: ${message}`);
  }
}

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function readPngDimensions(filePath: string): { readonly width: number; readonly height: number } {
  const buf = readFileSync(filePath);
  assert(buf.length >= 24, `PNG too small (${buf.length} bytes): ${filePath}`);
  assert(buf.subarray(0, 8).equals(PNG_MAGIC), `Invalid PNG signature: ${filePath}`);
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  assert(ihdrType === 'IHDR', `First PNG chunk is not IHDR (got ${ihdrType}): ${filePath}`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

function verifyHtmlCsp(htmlPath: string, distDir: string): void {
  const html = readFileSync(htmlPath, 'utf8');

  // Check every <script ...>...</script> tag has a src attribute and empty inline body
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let scriptCount = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    scriptCount++;
    const attrs = match[1] ?? '';
    const body = (match[2] ?? '').trim();
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    assert(srcMatch !== null, `Inline <script> without src found in ${htmlPath}`);
    assert(body.length === 0, `Non-empty inline <script> body found in ${htmlPath}`);

    const srcRef = srcMatch[1]!;
    assert(!/^https?:\/\//i.test(srcRef), `Remote script URL prohibited in MV3: ${srcRef}`);
    const resolved = resolve(dirname(htmlPath), srcRef);
    assert(existsSync(resolved), `Referenced script missing in dist-ext: ${srcRef}`);
  }
  assert(scriptCount > 0, `Expected at least one module <script src=...> in ${htmlPath}`);

  // Check for inline event handlers (e.g. onclick=, onload=, onerror=)
  const inlineHandlerRegex = /\s+on[a-z]+\s*=/i;
  assert(!inlineHandlerRegex.test(html), `Inline event handler attribute found in ${htmlPath}`);

  // Verify local CSS links exist
  const linkRegex = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
  while ((match = linkRegex.exec(html)) !== null) {
    const href = match[1]!;
    assert(!/^https?:\/\//i.test(href), `Remote stylesheet URL prohibited for offline extension: ${href}`);
    const resolved = resolve(dirname(htmlPath), href);
    assert(existsSync(resolved), `Referenced link asset missing in dist-ext: ${href}`);
  }

  // Ensure htmlPath stays inside distDir
  assert(!relative(distDir, htmlPath).startsWith('..'), `HTML path outside dist-ext: ${htmlPath}`);
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const distDir = resolve(scriptDir, '../dist-ext');
  assert(existsSync(distDir), `dist-ext/ not found at ${distDir}. Run npm run build:ext first.`);

  // 1. Validate manifest.json
  const manifestPath = resolve(distDir, 'manifest.json');
  assert(existsSync(manifestPath), 'dist-ext/manifest.json does not exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestShape;
  const pkgPath = resolve(scriptDir, '../package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };

  assert(manifest.manifest_version === 3, 'manifest_version must be 3');
  assert(typeof manifest.name === 'string' && manifest.name.length > 0 && manifest.name.length <= 75, 'manifest.name must be 1..75 chars');
  assert(typeof manifest.version === 'string' && /^\d+\.\d+\.\d+/.test(manifest.version), 'manifest.version must be valid semver');
  assert(
    manifest.version === pkg.version,
    `manifest.version (${String(manifest.version)}) must match package.json version (${String(pkg.version)})`,
  );
  assert(typeof manifest.description === 'string' && manifest.description.length <= 132, 'manifest.description must be <= 132 chars');

  assert(Array.isArray(manifest.permissions), 'manifest.permissions must be an array');
  const perms = [...manifest.permissions].sort();
  assert(
    perms.length === 2 && perms[0] === 'sidePanel' && perms[1] === 'storage',
    `manifest.permissions must strictly be ["storage", "sidePanel"], got ${JSON.stringify(manifest.permissions)}`,
  );
  assert(manifest.host_permissions === undefined, 'manifest must not declare host_permissions');
  assert(manifest.content_scripts === undefined, 'manifest must not declare content_scripts');
  assert(manifest.action?.default_popup === undefined, 'action.default_popup must not be set when using sidePanel');

  // 2. Validate referenced files (background, side_panel, icons)
  const swPathRel = manifest.background?.service_worker;
  assert(typeof swPathRel === 'string' && swPathRel.length > 0, 'background.service_worker is required');
  assert(manifest.background?.type === 'module', 'background.type must be "module"');
  const swPath = resolve(distDir, swPathRel);
  assert(existsSync(swPath), `Service worker file missing: ${swPathRel}`);
  const swCode = readFileSync(swPath, 'utf8');
  assert(swCode.includes('openPanelOnActionClick'), 'background.js must call openPanelOnActionClick');
  assert(!swCode.includes('openPanelOnActionIconClick'), 'background.js must NOT contain openPanelOnActionIconClick typo');

  const panelPathRel = manifest.side_panel?.default_path;
  assert(typeof panelPathRel === 'string' && panelPathRel.length > 0, 'side_panel.default_path is required');
  const panelPath = resolve(distDir, panelPathRel);
  assert(existsSync(panelPath), `Side panel HTML missing: ${panelPathRel}`);

  // 3. Validate 3 PNG icons (existence + real IHDR pixel dimensions)
  const expectedSizes = ['16', '48', '128'] as const;
  assert(manifest.icons && typeof manifest.icons === 'object', 'manifest.icons is required');
  assert(manifest.action?.default_icon && typeof manifest.action.default_icon === 'object', 'manifest.action.default_icon is required');

  const verifiedIcons: string[] = [];
  for (const sizeStr of expectedSizes) {
    const expectedPx = Number.parseInt(sizeStr, 10);
    const iconRel = manifest.icons[sizeStr];
    const actionIconRel = manifest.action.default_icon[sizeStr];
    assert(typeof iconRel === 'string' && iconRel.length > 0, `manifest.icons["${sizeStr}"] missing`);
    assert(actionIconRel === iconRel, `action.default_icon["${sizeStr}"] must match icons["${sizeStr}"]`);
    const iconAbs = resolve(distDir, iconRel);
    assert(existsSync(iconAbs), `Referenced icon file missing: ${iconRel}`);
    const dims = readPngDimensions(iconAbs);
    assert(
      dims.width === expectedPx && dims.height === expectedPx,
      `${iconRel} IHDR dimensions ${dims.width}x${dims.height} do not match declared ${expectedPx}x${expectedPx}`,
    );
    verifiedIcons.push(`${iconRel} (${dims.width}x${dims.height})`);
  }

  // 4. Validate zero inline scripts / handlers across all HTML files in dist-ext/
  const allFiles = walkFiles(distDir);
  for (const file of allFiles) {
    const rel = relative(distDir, file);
    const baseName = file.split('/').pop() ?? '';
    assert(!FORBIDDEN_FILES.has(baseName), `Forbidden file in dist-ext: ${rel}`);
    assert(extname(file) !== '.map', `Source map must not ship in dist-ext: ${rel}`);
    if (extname(file) === '.html') {
      verifyHtmlCsp(file, distDir);
    }
    if (baseName === 'manifest.json') {
      assert(rel === 'manifest.json', `Chrome Web Store forbids nested manifest.json: ${rel}`);
    }
  }

  // 5. Validate 4 tier packs & SHA-256 integrity
  const packsDir = resolve(distDir, 'packs');
  const packManifestPath = resolve(packsDir, 'pack-index.json');
  assert(existsSync(packManifestPath), 'dist-ext/packs/pack-index.json is missing');
  const packManifest = decodeManifest(readFileSync(packManifestPath, 'utf8'));
  let totalPuzzles = 0;

  for (const tier of DIFFICULTY_TIERS) {
    const meta = packManifest.tiers[tier];
    const tierPath = resolve(packsDir, meta.file);
    assert(existsSync(tierPath), `Pack file missing in dist-ext/packs: ${meta.file}`);
    const rawBuf = readFileSync(tierPath);
    assert(rawBuf.length === meta.bytes, `${meta.file} byte size ${rawBuf.length} !== manifest ${meta.bytes}`);
    const sha256 = createHash('sha256').update(rawBuf).digest('hex');
    assert(sha256 === meta.sha256, `${meta.file} SHA-256 mismatch (got ${sha256}, expected ${meta.sha256})`);
    const entries = decodePack(rawBuf.toString('utf8'));
    assert(entries.length === meta.count, `${meta.file} decoded count ${entries.length} !== ${meta.count}`);
    totalPuzzles += entries.length;
  }
  assert(totalPuzzles === packManifest.totalPuzzles, `Total puzzles ${totalPuzzles} !== ${packManifest.totalPuzzles}`);

  // 5b. Validate diagonal manifest & 3 diagonal shards SHA-256 integrity
  const diagManifestPath = resolve(packsDir, 'diagonal-index.json');
  assert(existsSync(diagManifestPath), 'dist-ext/packs/diagonal-index.json is missing');
  const diagManifest = decodeDiagonalManifest(readFileSync(diagManifestPath, 'utf8'));
  let diagTotalPuzzles = 0;

  for (const tier of DIAGONAL_TIERS) {
    const meta = diagManifest.tiers[tier];
    const tierPath = resolve(packsDir, meta.file);
    assert(existsSync(tierPath), `Diagonal pack file missing in dist-ext/packs: ${meta.file}`);
    const rawBuf = readFileSync(tierPath);
    assert(rawBuf.length === meta.bytes, `${meta.file} byte size ${rawBuf.length} !== manifest ${meta.bytes}`);
    const sha256 = createHash('sha256').update(rawBuf).digest('hex');
    assert(sha256 === meta.sha256, `${meta.file} SHA-256 mismatch (got ${sha256}, expected ${meta.sha256})`);
    const entries = decodePack(rawBuf.toString('utf8'));
    assert(entries.length === meta.count, `${meta.file} decoded count ${entries.length} !== ${meta.count}`);
    diagTotalPuzzles += entries.length;
  }
  assert(
    diagTotalPuzzles === diagManifest.totalPuzzles,
    `Diagonal total puzzles ${diagTotalPuzzles} !== ${diagManifest.totalPuzzles}`,
  );

  // 6. Validate total unpacked size < 1 MB
  let totalBytes = 0;
  for (const file of allFiles) {
    totalBytes += statSync(file).size;
  }
  assert(
    totalBytes < MAX_UNPACKED_BYTES,
    `Unpacked dist-ext/ size ${totalBytes} bytes exceeds 1 MB limit (${MAX_UNPACKED_BYTES} bytes)`,
  );

  console.log('✓ MV3 Extension Verification PASSED');
  console.log(`  Manifest:   ${manifest.name} v${manifest.version} (MV${manifest.manifest_version})`);
  console.log(`  Permissions: ${perms.join(', ')} (no host_permissions / tabs / content_scripts)`);
  console.log(`  Icons:      ${verifiedIcons.join(', ')}`);
  console.log(`  HTML CSP:   sidepanel.html verified (0 inline scripts, 0 inline handlers)`);
  console.log(`  Packs:      ${DIFFICULTY_TIERS.length} tiers / ${totalPuzzles} classic + ${DIAGONAL_TIERS.length} tiers / ${diagTotalPuzzles} diagonal (all SHA-256 matched)`);
  console.log(`  Files:      ${allFiles.length} files`);
  console.log(`  Total size: ${(totalBytes / 1024).toFixed(1)} KB (${totalBytes} bytes < 1024 KB limit)`);
}

main();
