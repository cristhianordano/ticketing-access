import '@acceso/design/styles.css';
import { initDisplay } from '@acceso/design/theme';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

initDisplay();

// biome-ignore lint/style/noNonNullAssertion: el elemento existe en index.html
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
