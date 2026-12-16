/**
 * Authentic NES (RP2A03) Web Audio synthesizer — zero external audio files.
 *
 * Uses Fourier-series PeriodicWave tables for exact 12.5%, 25%, and 50% duty-cycle
 * pulse channels, native triangle bass, a 15-bit LFSR stepped noise buffer, and a
 * gentle global 4.2 kHz low-pass filter to keep the 8-bit timbre crisp without harshness.
 */

export type TactileSoundCue =
  | 'tap'
  | 'place'
  | 'note'
  | 'erase'
  | 'error'
  | 'toggle-on'
  | 'toggle-off'
  | 'start'
  | 'unit-complete'
  | 'win';

export interface PlayTactileSoundOptions {
  /** Optional placement combo index (0, 1, 2...) for subtle ascending pitch variation. */
  readonly comboStep?: number;
}

type DutyCycle = '12.5' | '25' | '50';

interface NoteEvent {
  readonly offset: number;
  readonly duration: number;
  readonly freq: number;
  readonly gain?: number;
  readonly scoopCents?: number;
  readonly scoopSec?: number;
  readonly vibratoDelaySec?: number;
  readonly vibratoHz?: number;
  readonly vibratoCents?: number;
}

interface AudioEngine {
  readonly ctx: AudioContext;
  readonly masterGain: GainNode;
  readonly filter: BiquadFilterNode;
  readonly pulses: Record<DutyCycle, PeriodicWave>;
  readonly noiseBuffer: AudioBuffer;
  readonly detachStateListener?: () => void;
}

// C-major pitch table (A4 = 440 Hz)
const NOTE = {
  C3: 130.81,
  E3: 164.81,
  G3: 196.0,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  F5: 698.46,
  G5: 783.99,
  A5: 880.0,
  B5: 987.77,
  C6: 1046.5,
  E6: 1318.51,
} as const;

const PLACE_COMBO_PAIRS: readonly (readonly [number, number, number])[] = [
  [NOTE.C5, NOTE.G5, NOTE.C4],
  [NOTE.D5, NOTE.A5, NOTE.D4],
  [NOTE.E5, NOTE.C6, NOTE.E4],
];

const PULSE_HARMONICS = 48;
const LOWPASS_CUTOFF_HZ = 4200;
const MASTER_VOLUME = 0.24;

let engine: AudioEngine | null = null;
let needsRecovery = false;
let detachLifecycleListeners: (() => void) | null = null;

function isContextClosed(ctx: AudioContext): boolean {
  return ctx.state === 'closed';
}

function isContextRunning(ctx: AudioContext): boolean {
  return ctx.state === 'running';
}

function disposeEngine(target: AudioEngine | null): void {
  if (!target) return;
  try {
    target.detachStateListener?.();
  } catch {
    // Ignore listener cleanup errors
  }
  if (engine === target) {
    engine = null;
  }
  try {
    if (!isContextClosed(target.ctx) && typeof target.ctx.close === 'function') {
      void Promise.resolve(target.ctx.close()).catch(() => {});
    }
  } catch {
    // Ignore close errors on already-torn-down contexts
  }
}

function ensureLifecycleListeners(): void {
  if (detachLifecycleListeners) return;

  const cleanups: (() => void)[] = [];

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (engine) {
          needsRecovery = true;
        }
        return;
      }
      if (engine && !isContextClosed(engine.ctx) && !isContextRunning(engine.ctx)) {
        try {
          void Promise.resolve(engine.ctx.resume()).catch(() => {
            needsRecovery = true;
          });
        } catch {
          needsRecovery = true;
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    cleanups.push(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onPageHide = () => {
      if (engine) {
        needsRecovery = true;
      }
    };
    const onPageShow = () => {
      if (engine && !isContextClosed(engine.ctx) && !isContextRunning(engine.ctx)) {
        try {
          void Promise.resolve(engine.ctx.resume()).catch(() => {
            needsRecovery = true;
          });
        } catch {
          needsRecovery = true;
        }
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    cleanups.push(() => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    });
  }

  if (cleanups.length > 0) {
    detachLifecycleListeners = () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
      detachLifecycleListeners = null;
    };
  }
}

function resumeContext(eng: AudioEngine): Promise<boolean> {
  if (isContextRunning(eng.ctx)) return Promise.resolve(true);
  if (isContextClosed(eng.ctx)) {
    if (engine === eng) needsRecovery = true;
    return Promise.resolve(false);
  }
  try {
    return Promise.resolve(eng.ctx.resume())
      .then(() => {
        const running = engine === eng && isContextRunning(eng.ctx);
        if (!running && engine === eng) {
          needsRecovery = true;
        }
        return running;
      })
      .catch(() => {
        if (engine === eng) {
          needsRecovery = true;
        }
        return false;
      });
  } catch {
    if (engine === eng) {
      needsRecovery = true;
    }
    return Promise.resolve(false);
  }
}

/**
 * Internal test helper to reset singleton Web Audio state and lifecycle listeners.
 * @internal
 */
export function __resetTactileAudioForTests(): void {
  disposeEngine(engine);
  needsRecovery = false;
  detachLifecycleListeners?.();
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Builds an exact duty-cycle pulse PeriodicWave via Fourier cosine series:
 *   a_n = (2 / (n * pi)) * sin(n * pi * duty)
 */
function createPulseWave(ctx: AudioContext, duty: number): PeriodicWave {
  const real = new Float32Array(PULSE_HARMONICS + 1);
  const imag = new Float32Array(PULSE_HARMONICS + 1);
  for (let n = 1; n <= PULSE_HARMONICS; n++) {
    real[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
  }
  return ctx.createPeriodicWave(real, imag);
}

/**
 * Generates an NES 2A03-style stepped noise buffer using a 15-bit LFSR.
 */
function createSteppedNoiseBuffer(ctx: AudioContext, durationSec = 0.25): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let lfsr = 0x7fff;
  const stepSamples = Math.max(1, Math.round(sampleRate / 11000));
  let sampleValue = 1;

  for (let i = 0; i < length; i++) {
    if (i % stepSamples === 0) {
      const feedback = (lfsr ^ (lfsr >> 1)) & 1;
      lfsr = (lfsr >> 1) | (feedback << 14);
      sampleValue = (lfsr & 1) === 0 ? 1 : -1;
    }
    data[i] = sampleValue;
  }

  return buffer;
}

function ensureEngine(options?: { readonly recover?: boolean }): AudioEngine | null {
  if (engine) {
    if (isContextClosed(engine.ctx) || (options?.recover && needsRecovery)) {
      disposeEngine(engine);
      needsRecovery = false;
    } else {
      return engine;
    }
  }
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;

  try {
    needsRecovery = false;
    const ctx = new Ctor();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = LOWPASS_CUTOFF_HZ;
    filter.Q.value = 0.7;

    const masterGain = ctx.createGain();
    masterGain.gain.value = MASTER_VOLUME;

    filter.connect(masterGain);
    masterGain.connect(ctx.destination);

    let detachStateListener: (() => void) | undefined;
    if (typeof ctx.addEventListener === 'function') {
      const onStateChange = () => {
        if (engine?.ctx !== ctx) return;
        const state = ctx.state as string;
        if (state === 'interrupted' || state === 'closed') {
          needsRecovery = true;
        }
      };
      ctx.addEventListener('statechange', onStateChange);
      detachStateListener = () => {
        ctx.removeEventListener('statechange', onStateChange);
      };
    }

    engine = {
      ctx,
      masterGain,
      filter,
      pulses: {
        '12.5': createPulseWave(ctx, 0.125),
        '25': createPulseWave(ctx, 0.25),
        '50': createPulseWave(ctx, 0.5),
      },
      noiseBuffer: createSteppedNoiseBuffer(ctx),
      detachStateListener,
    };
    ensureLifecycleListeners();
    return engine;
  } catch {
    return null;
  }
}

/**
 * Synchronously creates and unlocks the Web Audio context inside a user gesture stack.
 * Also recovers from iOS/WebKit background interruption ('interrupted' / 'closed' / zombie contexts).
 */
export function unlockTactileAudio(enabled: boolean): void {
  if (!enabled) return;
  try {
    const eng = ensureEngine({ recover: true });
    if (!eng) return;
    if (!isContextRunning(eng.ctx)) {
      void resumeContext(eng);
    }
  } catch {
    // Silent fallback when Web Audio is unavailable
  }
}

function schedulePulseTone(
  eng: AudioEngine,
  start: number,
  duration: number,
  freq: number,
  peakGain: number,
  attackDuty: DutyCycle,
  sustainDuty?: DutyCycle,
  options?: {
    readonly attackSec?: number;
    readonly releaseSec?: number;
    readonly scoopCents?: number;
    readonly scoopSec?: number;
    readonly vibratoDelaySec?: number;
    readonly vibratoHz?: number;
    readonly vibratoCents?: number;
  },
): void {
  const { ctx, filter, pulses } = eng;
  const end = start + duration;
  const attackSec = Math.min(options?.attackSec ?? 0.004, duration * 0.25);
  const releaseSec = Math.min(options?.releaseSec ?? 0.018, duration * 0.45);
  const sustainLevel = peakGain * 0.82;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(peakGain, start + attackSec);
  if (duration > attackSec + releaseSec + 0.01) {
    env.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, sustainLevel),
      Math.max(start + attackSec + 0.005, end - releaseSec),
    );
  }
  env.gain.exponentialRampToValueAtTime(0.0001, end + 0.006);
  env.connect(filter);

  const attachPitchMod = (osc: OscillatorNode): OscillatorNode | null => {
    if (options?.scoopCents && options.scoopSec) {
      osc.detune.setValueAtTime(options.scoopCents, start);
      osc.detune.linearRampToValueAtTime(0, start + options.scoopSec);
    }
    if (options?.vibratoDelaySec !== undefined && duration > options.vibratoDelaySec + 0.03) {
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(options.vibratoHz ?? 6.2, start);
      const vibStart = start + options.vibratoDelaySec;
      lfoGain.gain.setValueAtTime(0, start);
      lfoGain.gain.setValueAtTime(0, vibStart);
      lfoGain.gain.linearRampToValueAtTime(options.vibratoCents ?? 15, vibStart + 0.06);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.detune);
      lfo.start(vibStart);
      lfo.stop(end + 0.02);
      return lfo;
    }
    return null;
  };

  if (!sustainDuty || sustainDuty === attackDuty || duration < 0.022) {
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(pulses[attackDuty]);
    osc.frequency.setValueAtTime(freq, start);
    attachPitchMod(osc);
    osc.connect(env);
    osc.start(start);
    osc.stop(end + 0.015);
    return;
  }

  // Authentic NES brass duty morph: crisp attackDuty -> fuller sustainDuty with 4 ms crossfade
  const split = start + Math.min(0.028, duration * 0.34);
  const fade = 0.004;

  const oscA = ctx.createOscillator();
  const gainA = ctx.createGain();
  oscA.setPeriodicWave(pulses[attackDuty]);
  oscA.frequency.setValueAtTime(freq, start);
  if (options?.scoopCents && options.scoopSec) {
    oscA.detune.setValueAtTime(options.scoopCents, start);
    oscA.detune.linearRampToValueAtTime(0, start + options.scoopSec);
  }
  gainA.gain.setValueAtTime(1, start);
  gainA.gain.setValueAtTime(1, Math.max(start, split - fade));
  gainA.gain.linearRampToValueAtTime(0, split + fade);
  oscA.connect(gainA);
  gainA.connect(env);
  oscA.start(start);
  oscA.stop(split + fade + 0.01);

  const oscB = ctx.createOscillator();
  const gainB = ctx.createGain();
  oscB.setPeriodicWave(pulses[sustainDuty]);
  oscB.frequency.setValueAtTime(freq, start);
  attachPitchMod(oscB);
  gainB.gain.setValueAtTime(0, start);
  gainB.gain.setValueAtTime(0, Math.max(start, split - fade));
  gainB.gain.linearRampToValueAtTime(1, split + fade);
  oscB.connect(gainB);
  gainB.connect(env);
  oscB.start(Math.max(start, split - fade - 0.002));
  oscB.stop(end + 0.015);
}

function scheduleTriangleTone(
  eng: AudioEngine,
  start: number,
  duration: number,
  freq: number,
  peakGain: number,
): void {
  const { ctx, filter } = eng;
  const end = start + duration;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, start);

  const env = ctx.createGain();
  const attackSec = Math.min(0.004, duration * 0.2);
  const releaseSec = Math.min(0.02, duration * 0.4);
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(peakGain, start + attackSec);
  env.gain.setValueAtTime(peakGain, Math.max(start + attackSec, end - releaseSec));
  env.gain.exponentialRampToValueAtTime(0.0001, end + 0.008);

  osc.connect(env);
  env.connect(filter);
  osc.start(start);
  osc.stop(end + 0.015);
}

function scheduleSteppedNoise(
  eng: AudioEngine,
  start: number,
  duration: number,
  peakGain: number,
): void {
  const { ctx, filter, noiseBuffer } = eng;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;

  const env = ctx.createGain();
  env.gain.setValueAtTime(peakGain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  src.connect(env);
  env.connect(filter);
  src.start(start);
  src.stop(start + duration + 0.01);
}

function scheduleVoiceSequence(
  eng: AudioEngine,
  baseTime: number,
  notes: readonly NoteEvent[],
  attackDuty: DutyCycle,
  sustainDuty: DutyCycle,
  defaultGain: number,
): void {
  for (const n of notes) {
    schedulePulseTone(
      eng,
      baseTime + n.offset,
      n.duration,
      n.freq,
      n.gain ?? defaultGain,
      attackDuty,
      sustainDuty,
      {
        scoopCents: n.scoopCents,
        scoopSec: n.scoopSec,
        vibratoDelaySec: n.vibratoDelaySec,
        vibratoHz: n.vibratoHz,
        vibratoCents: n.vibratoCents,
      },
    );
  }
}

function scheduleBassSequence(
  eng: AudioEngine,
  baseTime: number,
  notes: readonly NoteEvent[],
  defaultGain: number,
): void {
  for (const n of notes) {
    scheduleTriangleTone(eng, baseTime + n.offset, n.duration, n.freq, n.gain ?? defaultGain);
  }
}

const START_LEAD: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.06, freq: NOTE.C5 },
  { offset: 0.065, duration: 0.06, freq: NOTE.E5 },
  { offset: 0.13, duration: 0.18, freq: NOTE.G5 },
];

const START_HARMONY: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.06, freq: NOTE.G4 },
  { offset: 0.065, duration: 0.06, freq: NOTE.C5 },
  { offset: 0.13, duration: 0.18, freq: NOTE.E5 },
];

const START_BASS: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.07, freq: NOTE.C4 },
  { offset: 0.13, duration: 0.17, freq: NOTE.C4 },
];

const UNIT_COMPLETE_LEAD: readonly NoteEvent[] = [
  { offset: 0.03, duration: 0.062, freq: NOTE.E5 },
  { offset: 0.095, duration: 0.062, freq: NOTE.G5 },
  { offset: 0.16, duration: 0.062, freq: NOTE.C6 },
  {
    offset: 0.225,
    duration: 0.28,
    freq: NOTE.E6,
    vibratoDelaySec: 0.09,
    vibratoHz: 6.0,
    vibratoCents: 14,
  },
];

const UNIT_COMPLETE_HARMONY: readonly NoteEvent[] = [
  { offset: 0.03, duration: 0.062, freq: NOTE.C5 },
  { offset: 0.095, duration: 0.062, freq: NOTE.E5 },
  { offset: 0.16, duration: 0.062, freq: NOTE.G5 },
  { offset: 0.225, duration: 0.28, freq: NOTE.C6 },
];

const UNIT_COMPLETE_BASS: readonly NoteEvent[] = [
  { offset: 0.03, duration: 0.062, freq: NOTE.C4 },
  { offset: 0.095, duration: 0.062, freq: NOTE.G3 },
  { offset: 0.16, duration: 0.062, freq: NOTE.C4 },
  { offset: 0.225, duration: 0.28, freq: NOTE.C4 },
];

const WIN_LEAD: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.085, freq: NOTE.C5 },
  { offset: 0.1, duration: 0.085, freq: NOTE.E5 },
  { offset: 0.2, duration: 0.085, freq: NOTE.G5 },
  { offset: 0.31, duration: 0.21, freq: NOTE.C6 },
  { offset: 0.55, duration: 0.095, freq: NOTE.A5 },
  { offset: 0.66, duration: 0.095, freq: NOTE.B5 },
  {
    offset: 0.78,
    duration: 0.8,
    freq: NOTE.C6,
    scoopCents: -25,
    scoopSec: 0.025,
    vibratoDelaySec: 0.14,
    vibratoHz: 6.2,
    vibratoCents: 16,
  },
];

const WIN_HARMONY: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.085, freq: NOTE.G4 },
  { offset: 0.1, duration: 0.085, freq: NOTE.C5 },
  { offset: 0.2, duration: 0.085, freq: NOTE.E5 },
  { offset: 0.31, duration: 0.21, freq: NOTE.E5 },
  { offset: 0.55, duration: 0.095, freq: NOTE.F5 },
  { offset: 0.66, duration: 0.095, freq: NOTE.G5 },
  { offset: 0.78, duration: 0.78, freq: NOTE.E5 },
];

const WIN_BASS: readonly NoteEvent[] = [
  { offset: 0.0, duration: 0.09, freq: NOTE.C4 },
  { offset: 0.1, duration: 0.09, freq: NOTE.G3 },
  { offset: 0.2, duration: 0.09, freq: NOTE.C4 },
  { offset: 0.31, duration: 0.2, freq: NOTE.E4 },
  { offset: 0.55, duration: 0.1, freq: NOTE.F4 },
  { offset: 0.66, duration: 0.1, freq: NOTE.G4 },
  { offset: 0.78, duration: 0.14, freq: NOTE.C4 },
  { offset: 0.94, duration: 0.62, freq: NOTE.C3 },
];

function scheduleCue(
  eng: AudioEngine,
  cue: TactileSoundCue,
  options?: PlayTactileSoundOptions,
): void {
  const t = eng.ctx.currentTime + 0.002;

  switch (cue) {
      case 'tap': {
        schedulePulseTone(eng, t, 0.028, NOTE.E5, 0.3, '12.5', '25', {
          attackSec: 0.002,
          releaseSec: 0.012,
        });
        scheduleTriangleTone(eng, t, 0.024, NOTE.C4, 0.24);
        break;
      }

      case 'place': {
        const idx =
          options?.comboStep !== undefined && options.comboStep >= 0
            ? options.comboStep % PLACE_COMBO_PAIRS.length
            : 0;
        const [f1, f2, bass] = PLACE_COMBO_PAIRS[idx]!;
        schedulePulseTone(eng, t, 0.028, f1, 0.38, '12.5', '25', {
          attackSec: 0.002,
          releaseSec: 0.01,
        });
        schedulePulseTone(eng, t + 0.026, 0.058, f2, 0.44, '12.5', '25', {
          attackSec: 0.002,
          releaseSec: 0.02,
        });
        scheduleTriangleTone(eng, t, 0.075, bass, 0.36);
        break;
      }

      case 'note': {
        schedulePulseTone(eng, t, 0.032, NOTE.C6, 0.2, '12.5', undefined, {
          attackSec: 0.002,
          releaseSec: 0.014,
        });
        break;
      }

      case 'erase': {
        schedulePulseTone(eng, t, 0.035, NOTE.G5, 0.32, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.012,
        });
        schedulePulseTone(eng, t + 0.035, 0.065, NOTE.D5, 0.32, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.022,
        });
        scheduleTriangleTone(eng, t, 0.095, NOTE.G3, 0.32);
        break;
      }

      case 'error': {
        schedulePulseTone(eng, t, 0.068, NOTE.G3, 0.42, '25', undefined, {
          attackSec: 0.003,
          releaseSec: 0.016,
        });
        schedulePulseTone(eng, t + 0.088, 0.13, NOTE.E3, 0.44, '25', undefined, {
          attackSec: 0.003,
          releaseSec: 0.038,
        });
        scheduleTriangleTone(eng, t, 0.22, NOTE.C3, 0.42);
        scheduleSteppedNoise(eng, t, 0.036, 0.1);
        break;
      }

      case 'toggle-on': {
        schedulePulseTone(eng, t, 0.034, NOTE.E5, 0.3, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.01,
        });
        schedulePulseTone(eng, t + 0.034, 0.042, NOTE.A5, 0.34, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.016,
        });
        break;
      }

      case 'toggle-off': {
        schedulePulseTone(eng, t, 0.034, NOTE.A5, 0.3, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.01,
        });
        schedulePulseTone(eng, t + 0.034, 0.042, NOTE.E5, 0.3, '25', undefined, {
          attackSec: 0.002,
          releaseSec: 0.016,
        });
        break;
      }

      case 'start': {
        scheduleVoiceSequence(eng, t, START_LEAD, '12.5', '25', 0.4);
        scheduleVoiceSequence(eng, t, START_HARMONY, '25', '50', 0.22);
        scheduleBassSequence(eng, t, START_BASS, 0.36);
        break;
      }

      case 'unit-complete': {
        scheduleVoiceSequence(eng, t, UNIT_COMPLETE_LEAD, '12.5', '25', 0.4);
        scheduleVoiceSequence(eng, t, UNIT_COMPLETE_HARMONY, '25', '50', 0.24);
        scheduleBassSequence(eng, t, UNIT_COMPLETE_BASS, 0.34);
        break;
      }

      case 'win': {
        scheduleVoiceSequence(eng, t, WIN_LEAD, '12.5', '25', 0.44);
        scheduleVoiceSequence(eng, t, WIN_HARMONY, '25', '50', 0.26);
        scheduleBassSequence(eng, t, WIN_BASS, 0.38);
        break;
      }
    }
}

/**
 * Plays one of the authentic NES 2A03 sound cues.
 * When the Web Audio context is suspended or interrupted (e.g. after returning from
 * background), resumes it synchronously inside the user gesture and schedules the
 * cue once the context is running so notes are never dropped or clipped.
 */
export function playTactileSound(
  cue: TactileSoundCue,
  enabled: boolean,
  options?: PlayTactileSoundOptions,
): void {
  if (!enabled) return;
  try {
    const eng = ensureEngine({ recover: true });
    if (!eng) return;
    if (isContextRunning(eng.ctx)) {
      scheduleCue(eng, cue, options);
      return;
    }
    void resumeContext(eng).then((running) => {
      if (!running || engine !== eng) return;
      try {
        scheduleCue(eng, cue, options);
      } catch {
        // Silent fallback when Web Audio scheduling fails after resume
      }
    });
  } catch {
    // Silent fallback when Web Audio is unavailable or blocked
  }
}
