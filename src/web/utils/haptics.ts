/**
 * Cross-platform tactile haptics:
 * - Prefers standard `navigator.vibrate` (Android Chrome / supported browsers).
 * - Falls back on iOS 17.4+ Safari / PWA to toggling a hidden `<input type="checkbox" switch>`
 *   synchronously inside the user gesture stack to invoke the Taptic Engine.
 * - Silently no-ops on unsupported platforms.
 */

export type HapticPattern = 'light' | 'medium' | 'error';

const VIBRATE_PATTERNS: Record<HapticPattern, number | number[]> = {
  light: 10,
  medium: 18,
  error: [24, 32, 24],
};

let iosSwitchLabel: HTMLLabelElement | null = null;

function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports MacIntel with touch points
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

function getOrCreateIOSSwitchLabel(): HTMLLabelElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (iosSwitchLabel && iosSwitchLabel.isConnected) {
    return iosSwitchLabel;
  }

  const label = document.createElement('label');
  label.style.position = 'fixed';
  label.style.top = '0';
  label.style.left = '0';
  label.style.width = '1px';
  label.style.height = '1px';
  label.style.opacity = '0';
  label.style.pointerEvents = 'none';
  label.style.overflow = 'hidden';
  label.setAttribute('aria-hidden', 'true');
  label.tabIndex = -1;

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.setAttribute('aria-hidden', 'true');
  input.tabIndex = -1;

  label.appendChild(input);
  document.body.appendChild(label);
  iosSwitchLabel = label;
  return label;
}

export function triggerHaptic(pattern: HapticPattern, enabled: boolean): void {
  if (!enabled) return;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const ok = navigator.vibrate(VIBRATE_PATTERNS[pattern]);
      if (ok) return;
    }

    if (isAppleTouchDevice()) {
      const label = getOrCreateIOSSwitchLabel();
      if (label) {
        label.click();
      }
    }
  } catch {
    // Silent degradation on unsupported or restricted environments
  }
}
