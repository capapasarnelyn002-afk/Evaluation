/**
 * Registers the offline service worker (production only) and, once it is active,
 * tells it which files and public API answers this page already loaded, so the page
 * works offline after a single visit.
 */
const warmableUrls = (): string[] => {
  const urls = new Set<string>();
  for (const entry of performance.getEntriesByType('resource')) {
    try {
      const url = new URL(entry.name);
      if (url.origin !== window.location.origin) continue;
      const isAsset = url.pathname.startsWith('/assets/') || url.pathname.startsWith('/images/');
      const isPublicData = url.pathname.startsWith('/api/public/') && !/\/(submissions|responses)$/.test(url.pathname);
      if (isAsset || isPublicData) urls.add(url.pathname + url.search);
    } catch { /* ignore malformed entries */ }
  }
  return [...urls];
};

export const warmOfflineCache = async (): Promise<void> => {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: 'CACHE_URLS', urls: warmableUrls() });
    // Also keep every other open form and survey, so no page has to be opened first.
    if (navigator.onLine) registration.active?.postMessage({ type: 'WARM_PUBLIC' });
  } catch { /* offline support is optional */ }
};

export const registerServiceWorker = (): void => {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const secure = window.location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (!secure) return;
  const start = () => {
    // Ask the browser not to clear saved responses and answers when the phone is low on space.
    void navigator.storage?.persist?.().catch(() => undefined);
    navigator.serviceWorker.register('/sw.js').then(() => warmOfflineCache()).catch(error => {
      console.warn('Offline support could not be enabled.', error);
    });
  };
  // Whenever the internet comes back, refresh the saved copies in the background.
  window.addEventListener('online', () => { void warmOfflineCache(); });
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
};

/** True when this exact request is already stored for offline use. */
export const isStoredOffline = async (paths: string[]): Promise<boolean> => {
  if (!('caches' in window) || !paths.length) return false;
  try {
    const hits = await Promise.all(paths.map(path => caches.match(path)));
    return hits.every(Boolean);
  } catch { return false; }
};
