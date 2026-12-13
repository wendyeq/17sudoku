import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const FORBIDDEN_SEGMENTS = new Set(['.git', 'node_modules', '.env', 'CHROMEWEBSTORE.md', '.DS_Store', 'Thumbs.db']);

// Precomputed standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (FORBIDDEN_SEGMENTS.has(entry.name) || entry.name.endsWith('.map')) {
      continue;
    }
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

interface ZipEntryRecord {
  readonly nameBytes: Buffer;
  readonly crc: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly method: number;
  readonly localHeaderOffset: number;
}

function buildZipBuffer(rootDir: string, files: readonly string[]): Buffer {
  const localParts: Buffer[] = [];
  const records: ZipEntryRecord[] = [];
  let offset = 0;

  // Deterministic DOS date/time (2026-12-12 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 12;

  for (const absPath of files) {
    const relPath = relative(rootDir, absPath).split('\\').join('/');
    const nameBytes = Buffer.from(relPath, 'utf8');
    const raw = readFileSync(absPath);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    records.push({
      nameBytes,
      crc,
      compressedSize: payload.length,
      uncompressedSize: raw.length,
      method,
      localHeaderOffset: offset,
    });

    localParts.push(localHeader, nameBytes, payload);
    offset += localHeader.length + nameBytes.length + payload.length;
  }

  const centralParts: Buffer[] = [];
  let centralSize = 0;

  for (const rec of records) {
    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0); // central file header signature
    cdHeader.writeUInt16LE(20, 4); // version made by
    cdHeader.writeUInt16LE(20, 6); // version needed to extract
    cdHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    cdHeader.writeUInt16LE(rec.method, 10);
    cdHeader.writeUInt16LE(dosTime, 12);
    cdHeader.writeUInt16LE(dosDate, 14);
    cdHeader.writeUInt32LE(rec.crc, 16);
    cdHeader.writeUInt32LE(rec.compressedSize, 20);
    cdHeader.writeUInt32LE(rec.uncompressedSize, 24);
    cdHeader.writeUInt16LE(rec.nameBytes.length, 28);
    cdHeader.writeUInt16LE(0, 30); // extra length
    cdHeader.writeUInt16LE(0, 32); // comment length
    cdHeader.writeUInt16LE(0, 34); // disk number start
    cdHeader.writeUInt16LE(0, 36); // internal file attrs
    cdHeader.writeUInt32LE(0, 38); // external file attrs
    cdHeader.writeUInt32LE(rec.localHeaderOffset, 42);

    centralParts.push(cdHeader, rec.nameBytes);
    centralSize += cdHeader.length + rec.nameBytes.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // number of this disk
  eocd.writeUInt16LE(0, 6); // disk with start of central dir
  eocd.writeUInt16LE(records.length, 8);
  eocd.writeUInt16LE(records.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const distDir = resolve(repoRoot, 'dist-ext');
  const manifestPath = resolve(distDir, 'manifest.json');

  if (!existsSync(manifestPath)) {
    throw new Error('dist-ext/manifest.json not found. Run npm run build:ext first.');
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: string };
  const version = manifest.version ?? '0.0.0';
  const files = collectFiles(distDir);
  if (files.length === 0) {
    throw new Error('dist-ext/ has no files to package.');
  }

  const zipName = `17sudoku-ext-v${version}.zip`;
  const zipPath = resolve(repoRoot, zipName);
  const zipBuf = buildZipBuffer(distDir, files);
  writeFileSync(zipPath, zipBuf);

  const unpackedBytes = files.reduce((sum, f) => sum + statSync(f).size, 0);
  console.log(`✓ Packaged ${zipName}`);
  console.log(`  Entries:    ${files.length} files (manifest.json at archive root)`);
  console.log(`  Unpacked:   ${(unpackedBytes / 1024).toFixed(1)} KB (${unpackedBytes} bytes)`);
  console.log(`  Compressed: ${(zipBuf.length / 1024).toFixed(1)} KB (${zipBuf.length} bytes)`);
}

main();
