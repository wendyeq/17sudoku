/**
 * Copies plain text to the clipboard with an in-container textarea fallback.
 * Passing a container inside an open native <dialog> ensures focus/selection
 * still works while the rest of document.body is inert.
 */
export async function copyTextToClipboard(
  text: string,
  container?: HTMLElement | null,
): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. non-HTTPS context or iOS WebView quirks)
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const host = container ?? document.body;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  textarea.style.fontSize = '16px';

  const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  host.appendChild(textarea);

  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    prevFocused?.focus({ preventScroll: true });
  }
}
