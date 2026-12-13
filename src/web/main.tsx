import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/global.css';
import './styles/web-viewport.css';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

const isStandalone =
  ('standalone' in navigator &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true) ||
  window.matchMedia('(display-mode: standalone)').matches;

if (isStandalone) {
  document.documentElement.dataset.standalone = 'true';
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Ignore registration failures in restricted or non-secure contexts
    });
  });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
