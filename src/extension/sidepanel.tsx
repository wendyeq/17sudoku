import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../web/App.tsx';
import { ErrorBoundary } from '../web/components/ErrorBoundary.tsx';
import { setPackUrlResolver } from '../web/packs/loader.ts';
import { setStorageBundle } from '../web/storage/adapter.ts';
import '../web/styles/tokens.css';
import '../web/styles/global.css';
import { createChromeStorageBundle } from './chrome-storage.ts';

// Inject MV3 storage adapter and extension-relative pack resolver before mounting <App />
setStorageBundle(createChromeStorageBundle());
setPackUrlResolver((file) => chrome.runtime.getURL(`packs/${file}`));

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App compactHeader appVersion={chrome.runtime.getManifest().version} />
    </ErrorBoundary>
  </StrictMode>,
);
