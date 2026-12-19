// Installing the app (PWA): registers the service worker, offers "Install app"
// where the browser allows it, and tells people when a new version is ready.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, RefreshCw, WifiOff } from 'lucide-react';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferred: InstallEvent | null = null;
let waiting: ServiceWorker | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => subs.delete(f));

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    emit();
  });
  // Only on the built app: the dev server changes files on every save
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const track = (sw: ServiceWorker | null) => {
        if (!sw) return;
        const check = () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) {
            waiting = sw;
            emit();
          }
        };
        sw.addEventListener('statechange', check);
        check();
      };
      track(reg.waiting);
      reg.addEventListener('updatefound', () => track(reg.installing));
      // look for a new version when the app comes back to the front
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reg.update().catch(() => {}));
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded) return;
        reloaded = true;
        location.reload();
      });
    } catch {
      /* the app still works without it */
    }
  });
}

function usePwa() {
  return useSyncExternalStore(subscribe, () => `${!!deferred}|${!!waiting}`);
}

/** "Install app" in the sidebar: the browser's own prompt, or how-to on iPhone. */
export function InstallButton() {
  usePwa();
  const [tip, setTip] = useState(false);
  if (standalone()) return null;
  if (deferred)
    return (
      <button
        className="install-btn"
        onClick={async () => {
          const d = deferred;
          deferred = null;
          emit();
          await d?.prompt();
        }}
      >
        <Download size={15} /> Install the app
      </button>
    );
  if (!isIos()) return null;
  return (
    <>
      <button className="install-btn" onClick={() => setTip((t) => !t)} aria-expanded={tip}>
        <Download size={15} /> Install the app
      </button>
      {tip && <p className="install-tip">In Safari, tap the Share button, then “Add to Home Screen”.</p>}
    </>
  );
}

/** A bar that appears when a new version has been downloaded. */
export function UpdateBar() {
  usePwa();
  const [hidden, setHidden] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => (window.removeEventListener('online', on), window.removeEventListener('offline', off));
  }, []);
  if (!online)
    return (
      <div className="update-bar offline" role="status">
        <WifiOff size={15} /> You’re offline. Nothing can be saved until the connection is back.
      </div>
    );
  if (!waiting || hidden) return null;
  return (
    <div className="update-bar" role="status">
      <span>A new version of the app is ready.</span>
      <button onClick={() => waiting?.postMessage('skip-waiting')}>
        <RefreshCw size={14} /> Update
      </button>
      <button onClick={() => setHidden(true)}>Later</button>
    </div>
  );
}
