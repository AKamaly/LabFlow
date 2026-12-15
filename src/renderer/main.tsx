import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { RuntimeApp } from './runtime/RuntimeApp';
import { applyDocumentLocale } from './i18n';
import { ErrorBoundary } from './shell/ErrorBoundary';

applyDocumentLocale(); // Lang and dir before the first frame

const root = document.getElementById('root');
if (!root) throw new Error('LabFlow could not find its root element.');
// A built app loads this page with #runtime: the main program's panel only, never the editor.
const runtime = window.location.hash.replace(/^#/, '') === 'runtime';
createRoot(root).render(
  <StrictMode>
    {/* I16: never a blank window */}
    <ErrorBoundary name="window">{runtime ? <RuntimeApp /> : <App />}</ErrorBoundary>
  </StrictMode>,
);
