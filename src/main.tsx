import React from 'react';
import {createRoot} from 'react-dom/client';
import './index.css';
import { AppErrorFallback } from './components/AppErrorBoundary';

const rootEl = document.getElementById('root');

if (rootEl) {
  const root = createRoot(rootEl);

  // App is imported dynamically on purpose. Some modules (for example the Supabase client)
  // validate configuration while they are being evaluated and throw at import time. A static
  // import would fail before React mounts, which no ErrorBoundary can catch and which
  // shows up as a blank white page. Here the failure is rendered as a readable error instead.
  import('./App.tsx')
    .then(({ default: App }) => {
      root.render(<App />);
    })
    .catch((error: unknown) => {
      console.error('[startup] Module initialization failed:', (error as any)?.name || 'LOAD_ERROR');
      root.render(
        <AppErrorFallback error={error} onReset={() => window.location.reload()} resetLabel="Reload" />
      );
    });
}
