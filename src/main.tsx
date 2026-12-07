import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/global.css';

window.AdeiLoader?.setProgress(45);

if ('serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

try {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  window.AdeiLoader?.setProgress(75);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.AdeiLoader?.finish();
    });
  });
} catch {
  window.AdeiLoader?.fail('Something went wrong. Tap Reload to try again.');
}
