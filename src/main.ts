import { init } from './app';

init();

// Not in dev, where caching would fight hot reload.
const isLocalhost = ['localhost', '127.0.0.1'].includes(
  window.location.hostname
);
if ('serviceWorker' in navigator && !isLocalhost) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Offline support is best-effort.
  });
}
