import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/global.css';

window.AdeiLoader?.setProgress(45);

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      void registration?.update();
    },
  });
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
