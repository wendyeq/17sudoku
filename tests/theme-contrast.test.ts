import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type ThemeName = 'eyecare' | 'dark' | 'light';

interface RGB {
  r: number;
  g: number;
  b: number;
  a: number;
}

const ROOT_DIR = process.cwd();
const TOKENS_PATH = path.resolve(ROOT_DIR, 'src/web/styles/tokens.css');
const COMPONENTS_DIR = path.resolve(ROOT_DIR, 'src/web/components');
const BOARD_CSS_PATH = path.resolve(COMPONENTS_DIR, 'Board.module.css');

/**
 * Splits a `light-dark(a, b)` argument list at the top-level comma (respecting nested parens).
 */
function splitLightDark(inner: string): [string, string] | null {
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      return [inner.slice(0, i).trim(), inner.slice(i + 1).trim()];
    }
  }
  return null;
}

function extractBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx === -1) return '';
  const open = css.indexOf('{', idx);
  if (open === -1) return '';
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) {
        return css.slice(open + 1, i);
      }
    }
  }
  return '';
}

function parseCustomProps(block: string): Map<string, string> {
  // Strip nested blocks (e.g. &:has(...)) and comments before parsing `--foo: value;`
  const cleaned = block
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/&[^{]*\{[^}]*\}/g, '');
  const props = new Map<string, string>();
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    props.set(match[1]!, match[2]!.trim());
  }
  return props;
}

function loadThemeTokens(): Record<ThemeName, Map<string, string>> {
  const css = fs.readFileSync(TOKENS_PATH, 'utf8');
  const rootProps = parseCustomProps(extractBlock(css, ':root {'));
  const darkOverrides = parseCustomProps(extractBlock(css, ":root[data-theme='dark']"));
  const lightOverrides = parseCustomProps(extractBlock(css, ":root[data-theme='light']"));

  const themes: Record<ThemeName, Map<string, string>> = {
    eyecare: new Map(),
    dark: new Map(),
    light: new Map(),
  };

  for (const [key, raw] of rootProps) {
    if (raw.startsWith('light-dark(') && raw.endsWith(')')) {
      const pair = splitLightDark(raw.slice('light-dark('.length, -1));
      if (pair) {
        themes.eyecare.set(key, pair[0]);
        themes.light.set(key, pair[0]);
        themes.dark.set(key, pair[1]);
        continue;
      }
    }
    themes.eyecare.set(key, raw);
    themes.dark.set(key, raw);
    themes.light.set(key, raw);
  }

  for (const [key, val] of darkOverrides) {
    themes.dark.set(key, val);
  }
  for (const [key, val] of lightOverrides) {
    themes.light.set(key, val);
  }

  return themes;
}

function parseColor(value: string): RGB {
  const trimmed = value.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0]! + hex[0]!, 16),
        g: parseInt(hex[1]! + hex[1]!, 16),
        b: parseInt(hex[2]! + hex[2]!, 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
  }
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (rgbaMatch) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1,
    };
  }
  throw new Error(`Unsupported color literal in tokens.css: "${value}"`);
}

function composite(fg: RGB, bg: RGB): RGB {
  const alpha = fg.a;
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

function relativeLuminance(c: RGB): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

function contrastRatio(fg: RGB, bg: RGB): number {
  const opaqueBg = bg.a < 1 ? composite(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const opaqueFg = fg.a < 1 ? composite(fg, opaqueBg) : fg;
  const l1 = relativeLuminance(opaqueFg);
  const l2 = relativeLuminance(opaqueBg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('multi-theme tokens & CSS contrast guards', () => {
  const themes = loadThemeTokens();

  it('meets WCAG contrast ratios across eyecare, dark, and light themes', () => {
    const pairs: Array<{
      readonly label: string;
      readonly fg: string;
      readonly bg: string;
      readonly underlay?: string;
      readonly minRatio: number;
    }> = [
      // Core surfaces & text
      { label: 'primary text on page', fg: '--text-primary', bg: '--bg-page', minRatio: 7 },
      { label: 'primary text on surface', fg: '--text-primary', bg: '--bg-surface', minRatio: 7 },
      { label: 'secondary text on surface', fg: '--text-secondary', bg: '--bg-surface', minRatio: 4.5 },
      { label: 'inverse text on accent', fg: '--text-inverse', bg: '--accent', minRatio: 4.5 },
      { label: 'accent text on soft accent', fg: '--accent-text', bg: '--accent-soft', minRatio: 4.5 },

      // Board digits & notes
      { label: 'given digit on board', fg: '--cell-given-text', bg: '--board-bg', minRatio: 7 },
      { label: 'user digit on board', fg: '--cell-user-text', bg: '--board-bg', minRatio: 4.5 },
      { label: 'note digit on board', fg: '--cell-note-text', bg: '--board-bg', minRatio: 4.5 },
      { label: 'same-digit given', fg: '--cell-same-given-text', bg: '--cell-same-bg', minRatio: 4.5 },
      { label: 'same-digit user', fg: '--cell-same-user-text', bg: '--cell-same-bg', minRatio: 4.5 },
      { label: 'active note highlight', fg: '--cell-note-active', bg: '--cell-note-active-bg', minRatio: 4.5 },

      // Selected cell (including scratch digit & inverted badge)
      { label: 'selected cell text/scratch digit', fg: '--cell-selected-text', bg: '--cell-selected-bg', minRatio: 4.5 },
      { label: 'selected cell note text', fg: '--cell-selected-note-text', bg: '--cell-selected-bg', minRatio: 4.0 },
      { label: 'selected scratch badge', fg: '--cell-selected-bg', bg: '--cell-selected-text', minRatio: 4.5 },

      // Dojo scratch, forcing chain, hints, errors
      { label: 'scratch digit on scratch cell', fg: '--scratch-text', bg: '--scratch-bg', minRatio: 4.5 },
      { label: 'scratch step badge', fg: '--chain-badge-text', bg: '--scratch-badge-bg', minRatio: 4.5 },
      { label: 'chain assume digit', fg: '--chain-assume-text', bg: '--chain-assume-bg', minRatio: 4.5 },
      { label: 'chain assume badge', fg: '--chain-badge-text', bg: '--chain-assume-ring', minRatio: 4.5 },
      { label: 'chain step digit', fg: '--chain-step-text', bg: '--chain-step-bg', minRatio: 4.5 },
      { label: 'chain step badge', fg: '--chain-badge-text', bg: '--chain-step-ring', minRatio: 3.0 },
      { label: 'hint place digit', fg: '--hint-place-text', bg: '--hint-place-bg', minRatio: 4.5 },
      { label: 'hint elim text', fg: '--hint-elim-text', bg: '--hint-elim-bg', minRatio: 4.5 },
      { label: 'error text on error bg', fg: '--error-text', bg: '--error-bg', minRatio: 4.5 },
      { label: 'error badge text', fg: '--error-text', bg: '--error-badge-bg', underlay: '--error-bg', minRatio: 4.5 },
      { label: 'error step badge', fg: '--chain-badge-text', bg: '--error-ring', minRatio: 4.5 },
      { label: 'success text on success bg', fg: '--success-text', bg: '--success-bg', minRatio: 4.5 },
      { label: 'win gold text', fg: '--win-gold-text', bg: '--win-gold-bg', minRatio: 4.5 },
      { label: 'clue17 cta text', fg: '--win-clue17-btn-text', bg: '--win-clue17-btn-bg', minRatio: 3.5 },
    ];

    const failures: string[] = [];

    for (const themeName of ['eyecare', 'dark', 'light'] as const) {
      const map = themes[themeName];
      for (const pair of pairs) {
        const fgRaw = map.get(pair.fg);
        const bgRaw = map.get(pair.bg);
        if (!fgRaw || !bgRaw) {
          failures.push(`[${themeName}] missing token for "${pair.label}" (${pair.fg} / ${pair.bg})`);
          continue;
        }
        let bgColor = parseColor(bgRaw);
        if (pair.underlay) {
          const underRaw = map.get(pair.underlay);
          if (!underRaw) {
            failures.push(`[${themeName}] missing underlay token ${pair.underlay}`);
            continue;
          }
          bgColor = composite(bgColor, parseColor(underRaw));
        }
        const ratio = contrastRatio(parseColor(fgRaw), bgColor);
        if (ratio < pair.minRatio) {
          failures.push(
            `[${themeName}] "${pair.label}" (${pair.fg}=${fgRaw} on ${pair.bg}=${bgRaw}) contrast ${ratio.toFixed(2)} < ${pair.minRatio}`,
          );
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('forbids raw color literals in component CSS modules (use tokens.css instead)', () => {
    // Theme swatch preview dots in Header.module.css intentionally depict fixed theme palettes.
    const allowlist = new Set(['Header.module.css']);
    const cssFiles = fs
      .readdirSync(COMPONENTS_DIR)
      .filter((name) => name.endsWith('.css') && !allowlist.has(name));

    const violations: string[] = [];
    const colorLiteralRe = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g;

    for (const file of cssFiles) {
      const content = fs
        .readFileSync(path.join(COMPONENTS_DIR, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const matches = line.match(colorLiteralRe);
        if (matches) {
          violations.push(`${file}:${idx + 1} -> ${matches.join(', ')} (${line.trim()})`);
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it('preserves Board.module.css overlay cascade order and selected/error foreground coverage', () => {
    const css = fs.readFileSync(BOARD_CSS_PATH, 'utf8');

    const orderedSelectors = [
      '.scratchCell {',
      '.sameDigit {',
      '.selected {',
      '.hintFocus {',
      '.hintElimCell {',
      '.chainStep {',
      '.chainAssume {',
      '.hintPlace {',
      '.error {',
    ];

    let prevPos = -1;
    for (const sel of orderedSelectors) {
      const pos = css.indexOf(sel);
      expect(pos, `Expected "${sel}" to exist in Board.module.css`).toBeGreaterThan(-1);
      expect(pos, `Expected "${sel}" to appear after previous layer in Board.module.css`).toBeGreaterThan(prevPos);
      prevPos = pos;
    }

    // Selected cell must recolor scratch digits, scratch badges, and bivalue dots for contrast
    expect(css).toContain('.scratchDigit');
    expect(css).toMatch(/\.selected[^\{]*\.scratchDigit/);
    expect(css).toMatch(/\.selected[^\{]*\.scratchBadge/);
    expect(css).toMatch(/\.selected[^\{]*\.bivalueDot/);

    // Error cell must recolor scratch and chain digits
    expect(css).toMatch(/\.error\s+\.scratchDigit/);
    expect(css).toMatch(/\.error\s+\.chainAssumeDigit/);
    expect(css).toMatch(/\.error\s+\.chainStepDigit/);
  });
});
