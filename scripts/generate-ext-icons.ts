import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZES = [16, 48, 128] as const;

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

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

function makeChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function blendPixel(
  rgba: Uint8Array,
  width: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  if (alpha <= 0 || x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx + 3 >= rgba.length) return;

  const srcA = clamp(alpha, 0, 1);
  const dstA = rgba[idx + 3]! / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;

  const outR = (r * srcA + rgba[idx]! * dstA * (1 - srcA)) / outA;
  const outG = (g * srcA + rgba[idx + 1]! * dstA * (1 - srcA)) / outA;
  const outB = (b * srcA + rgba[idx + 2]! * dstA * (1 - srcA)) / outA;

  rgba[idx] = Math.round(clamp(outR, 0, 255));
  rgba[idx + 1] = Math.round(clamp(outG, 0, 255));
  rgba[idx + 2] = Math.round(clamp(outB, 0, 255));
  rgba[idx + 3] = Math.round(clamp(outA * 255, 0, 255));
}

/**
 * Signed distance to a centered rounded rectangle of half-size (hx, hy) and corner radius r.
 */
function roundedBoxSdf(px: number, py: number, hx: number, hy: number, r: number): number {
  const qx = Math.abs(px) - (hx - r);
  const qy = Math.abs(py) - (hy - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

/**
 * Signed distance from point (px, py) to line segment (ax, ay)-(bx, by).
 */
function segmentSdf(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

/**
 * Crisp 16x16 bitmap mask for "17" centered in a 16x16 icon.
 */
const BITMAP_16_17: readonly string[] = [
  '................',
  '................',
  '................',
  '................',
  '....##..#####...',
  '...###..#####...',
  '....##.....##...',
  '....##....##....',
  '....##....##....',
  '....##...##.....',
  '....##...##.....',
  '...####..##.....',
  '................',
  '................',
  '................',
  '................',
];

function renderIconRgba(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const margin = size === 16 ? 0.5 : size * 0.04;
  const half = size / 2 - margin;
  const radius = size * 0.22;

  // Pass 1: Rounded cobalt-blue badge with subtle top-to-bottom depth gradient & inner border
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      const dist = roundedBoxSdf(px, py, half, half, radius);
      const coverage = clamp(0.5 - dist, 0, 1);
      if (coverage <= 0) continue;

      const t = y / (size - 1);
      // Matches --accent (#1d5fd1) with refined studio gradient
      const bgR = 38 + (20 - 38) * t;
      const bgG = 109 + (73 - 109) * t;
      const bgB = 229 + (178 - 229) * t;
      blendPixel(rgba, size, x, y, bgR, bgG, bgB, coverage);

      // Subtle top inner sheen on larger sizes
      if (size >= 48 && dist > -2.2 && dist <= 0) {
        const edgeAlpha = (1 - Math.abs(dist + 1.1) / 1.1) * 0.16 * coverage;
        blendPixel(rgba, size, x, y, 255, 255, 255, edgeAlpha);
      }
    }
  }

  // Pass 2: Subtle 3x3 Sudoku grid lines inside the badge (for 48px and 128px)
  if (size >= 48) {
    const gridPad = size * 0.15;
    const gridSpan = size - gridPad * 2;
    const lineHalf = Math.max(0.75, size * 0.011);
    const gridCoords = [
      gridPad + gridSpan / 3,
      gridPad + (gridSpan * 2) / 3,
    ];

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        if (
          px < gridPad ||
          px > size - gridPad ||
          py < gridPad ||
          py > size - gridPad
        ) {
          continue;
        }
        let minDist = Infinity;
        for (const g of gridCoords) {
          minDist = Math.min(minDist, Math.abs(px - g), Math.abs(py - g));
        }
        const lineCov = clamp(lineHalf + 0.5 - minDist, 0, 1);
        if (lineCov > 0) {
          blendPixel(rgba, size, x, y, 255, 255, 255, lineCov * 0.18);
        }
      }
    }
  }

  // Pass 3: Render crisp white "17" emblem
  if (size === 16) {
    for (let y = 0; y < 16; y++) {
      const row = BITMAP_16_17[y]!;
      for (let x = 0; x < 16; x++) {
        if (row[x] === '#') {
          blendPixel(rgba, size, x, y, 255, 255, 255, 0.98);
        }
      }
    }
    return rgba;
  }

  // Vector SDF strokes for "1" and "7" (normalized 0..1 coordinates)
  const strokeRadius = size * 0.056;
  const strokes: ReadonlyArray<readonly [number, number, number, number]> = [
    // Digit "1": angled flag, vertical stem, crisp serif base
    [0.24, 0.35, 0.33, 0.27],
    [0.33, 0.27, 0.33, 0.72],
    [0.24, 0.72, 0.42, 0.72],
    // Digit "7": clean top bar and diagonal stem
    [0.52, 0.27, 0.78, 0.27],
    [0.78, 0.27, 0.59, 0.73],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      let minDist = Infinity;
      let shadowDist = Infinity;
      for (const [x1, y1, x2, y2] of strokes) {
        const d = segmentSdf(px, py, x1 * size, y1 * size, x2 * size, y2 * size);
        if (d < minDist) minDist = d;
        const sd = segmentSdf(
          px,
          py - size * 0.02,
          x1 * size,
          y1 * size,
          x2 * size,
          y2 * size,
        );
        if (sd < shadowDist) shadowDist = sd;
      }

      const shadowCov = clamp(strokeRadius + 1.0 - shadowDist, 0, 1);
      if (shadowCov > 0) {
        blendPixel(rgba, size, x, y, 10, 30, 82, shadowCov * 0.24);
      }

      const fgCov = clamp(strokeRadius + 0.5 - minDist, 0, 1);
      if (fgCov > 0) {
        blendPixel(rgba, size, x, y, 255, 255, 255, fgCov);
      }
    }
  }

  return rgba;
}

function main(): void {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(scriptDir, '../public-ext/icons');
  mkdirSync(outDir, { recursive: true });

  for (const size of SIZES) {
    const rgba = renderIconRgba(size);
    const png = encodePngRgba(size, size, rgba);
    const outPath = resolve(outDir, `icon-${size}.png`);
    writeFileSync(outPath, png);
    console.log(`Generated ${outPath} (${size}x${size}, ${png.length} bytes)`);
  }
}

main();
