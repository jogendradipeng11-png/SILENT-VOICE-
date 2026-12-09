import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Clean up any legacy pre-Workbox service worker caches that could serve stale Vite dev chunks
async function cleanupLegacyCachesAndRegisterSW() {
  try {
    let purgedLegacy = false;
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('silentvoice-offline'))
          .map(async (key) => {
            purgedLegacy = true;
            await caches.delete(key);
          })
      );
    }

    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        const scriptUrl = reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
        // Unregister legacy /sw.js during dev so it cannot intercept Vite's /node_modules/.vite/deps/*
        if (import.meta.env.DEV && scriptUrl.endsWith('/sw.js')) {
          await reg.unregister();
          purgedLegacy = true;
        }
      }

      registerSW({
        immediate: true,
        onRegisterError() {
          // Service worker registration is progressive; ignore in restricted frames
        },
      });
    }

    // If a stale pre-Workbox SW was active during this load, reload once cleanly
    if (purgedLegacy && !sessionStorage.getItem('sv_sw_migrated')) {
      sessionStorage.setItem('sv_sw_migrated', '1');
      window.location.reload();
    }
  } catch {
    // Progressive fallback
  }
}

void cleanupLegacyCachesAndRegisterSW();

createRoot(document.getElementById('root')!).render(<App />);
