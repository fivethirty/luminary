import { init } from './app';

init();

// Added December 2026: removes the old offline copy from past visitors.
async function removeOfflineCopy() {
  const workers = await navigator.serviceWorker.getRegistrations();
  await Promise.all(workers.map((worker) => worker.unregister()));
  const names = await caches.keys();
  await Promise.all(names.map((name) => caches.delete(name)));
}
if ('serviceWorker' in navigator) removeOfflineCopy().catch(() => {});
