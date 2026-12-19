/**
 * Demo mode. Type `demomode()` in the browser console to try the whole app with made-up data:
 * signing in as different roles, recording money, running the rota… everything runs inside this
 * browser and nothing reaches the real database. `demomode(false)` leaves it, `demoreset()` starts over.
 */
const FLAG = 'mms-demo';

export const isDemo = () => {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
};

export async function resetDemo() {
  const { DEMO_DB } = await import('./engine');
  sessionStorage.removeItem('mms-demo-cookies');
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(`/pglite/${DEMO_DB}`);
    req.onsuccess = req.onerror = req.onblocked = () => r(null);
  });
  location.href = '/';
}

export function leaveDemo() {
  localStorage.removeItem(FLAG);
  sessionStorage.removeItem('mms-demo-cookies');
  location.href = '/';
}

declare global {
  interface Window {
    demomode: (on?: boolean) => string;
    demoreset: () => string;
  }
}

window.demomode = (on = true) => {
  if (on) {
    localStorage.setItem(FLAG, '1');
    setTimeout(() => (location.href = '/'), 50);
    return 'Opening demo mode with made-up data. Sign in with any demo account (password: demo-password).';
  }
  setTimeout(leaveDemo, 50);
  return 'Leaving demo mode.';
};
window.demoreset = () => {
  if (!isDemo()) return 'Demo mode is off. Type demomode() first.';
  resetDemo();
  return 'Starting the demo again with fresh data.';
};
