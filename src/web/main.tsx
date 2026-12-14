import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import './styles/web-viewport.css';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

declare global {
  interface Window {
    __17S_BOOT__?: {
      done: () => void;
    };
  }
}

const isStandalone =
  ('standalone' in navigator &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true) ||
  window.matchMedia('(display-mode: standalone)').matches;

if (isStandalone) {
  document.documentElement.dataset.standalone = 'true';
}

function scheduleServiceWorkerRegistration(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Ignore registration failures in restricted or non-secure contexts
    });
  };
  const defer = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(register, { timeout: 2500 });
    } else {
      window.setTimeout(register, 1200);
    }
  };
  if (document.readyState === 'complete') {
    defer();
  } else {
    window.addEventListener('load', defer, { once: true });
  }
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found');
}

function ensureAppStylesheetApplied(): Promise<void> {
  const link = document.querySelector<HTMLLinkElement>('link[data-app-css]');
  if (!link || link.rel === 'stylesheet') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, 300);
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    link.rel = 'stylesheet';
  });
}

function mountApp(): void {
  window.__17S_BOOT__?.done();
  createRoot(container!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
  scheduleServiceWorkerRegistration();
}

const cssLink = document.querySelector<HTMLLinkElement>('link[data-app-css]');
if (cssLink && cssLink.rel !== 'stylesheet') {
  void ensureAppStylesheetApplied().then(mountApp);
} else {
  mountApp();
}
