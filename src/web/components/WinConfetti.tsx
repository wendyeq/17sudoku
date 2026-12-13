import { useEffect, useRef } from 'react';
import type { ResolvedTheme } from '../state/game-store.ts';
import type { WinTier } from '../utils/win-summary.ts';
import styles from './WinConfetti.module.css';

export interface WinConfettiProps {
  readonly burstKey: number;
  readonly theme: ResolvedTheme;
  readonly tier?: WinTier;
}

const CONFETTI_PRESETS: Readonly<
  Record<WinTier, { readonly count: number; readonly durationMs: number }>
> = {
  standard: { count: 24, durationMs: 1050 },
  highlight: { count: 48, durationMs: 1550 },
  clue17: { count: 64, durationMs: 1850 },
};

const CLUE17_PALETTES: Readonly<Record<ResolvedTheme, readonly string[]>> = {
  eyecare: ['#d89b2b', '#f0b429', '#b47812', '#9a650d', '#e29619'],
  dark: ['#d89b2b', '#f5be4a', '#fde07a', '#b47812', '#fff1c1'],
  light: ['#c88719', '#e5a01d', '#b47812', '#8f5908', '#d99b26'],
};

const PALETTES: Readonly<Record<ResolvedTheme, readonly string[]>> = {
  eyecare: ['#276e57', '#d89b2b', '#4d9b7c', '#c96b4b', '#8778b8'],
  dark: ['#5ba4ff', '#f5be4a', '#86efac', '#c4b5fd', '#fda4af'],
  light: ['#1d5fd1', '#e09a1e', '#16a34a', '#e11d48', '#7c3aed'],
};

interface Particle {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly w: number;
  readonly h: number;
  readonly rot: number;
  readonly vrot: number;
  readonly color: string;
  readonly shape: 0 | 1 | 2;
}

export function WinConfetti({ burstKey, theme, tier = 'highlight' }: WinConfettiProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (burstKey <= 0) return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = parent.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 2, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const preset = CONFETTI_PRESETS[tier];
    const palette = tier === 'clue17' ? CLUE17_PALETTES[theme] : PALETTES[theme];
    const count = preset.count;
    const particles: Particle[] = Array.from({ length: count }, (_, i) => {
      const leftSide = i % 2 === 0;
      const spread = (i / count - 0.5) * 1.45 + Math.sin(i * 13.7) * 0.22;
      const angle = -Math.PI / 2 + spread;
      const speed = 3.8 + (i % 7) * 0.75;
      return {
        x: leftSide
          ? width * (0.08 + ((i * 19) % 28) / 100)
          : width * (0.64 + ((i * 23) % 28) / 100),
        y: height * 0.26,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.6,
        w: 5.5 + (i % 4),
        h: 3 + (i % 3),
        rot: (i * 0.7) % (Math.PI * 2),
        vrot: (i % 2 === 0 ? 1 : -1) * (0.08 + (i % 5) * 0.02),
        color: palette[i % palette.length]!,
        shape: (i % 3) as 0 | 1 | 2,
      };
    });

    let rafId = 0;
    const start = performance.now();
    const durationMs = preset.durationMs;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      ctx.clearRect(0, 0, width, height);
      const alpha = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);
      ctx.globalAlpha = alpha;

      for (const p of particles) {
        const px = p.x + p.vx * t * 34;
        const py = p.y + p.vy * t * 34 + 0.5 * 460 * t * t;
        const rot = p.rot + p.vrot * t * 40;

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.fillStyle = p.color;

        if (p.shape === 1) {
          ctx.beginPath();
          ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 2) {
          ctx.beginPath();
          ctx.moveTo(0, -p.w * 0.55);
          ctx.lineTo(p.h * 0.6, 0);
          ctx.lineTo(0, p.w * 0.55);
          ctx.lineTo(-p.h * 0.6, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }

      ctx.globalAlpha = 1;

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [burstKey, theme, tier]);

  if (burstKey <= 0) return null;
  return <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />;
}
