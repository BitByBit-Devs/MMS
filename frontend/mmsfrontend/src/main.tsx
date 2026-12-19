import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App';
import { isDemo, leaveDemo, resetDemo } from './demo';
import { setupPwa, UpdateBar } from './pwa';
import './styles.css';

setupPwa();

// started once, even when React runs effects twice in development
let engine: Promise<unknown> | null = null;

function DemoBoot() {
  const [step, setStep] = useState('Loading');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    engine ??= import('./demo/engine').then((m) => m.startEngine((t) => window.dispatchEvent(new CustomEvent('mms-demo-step', { detail: t }))));
    const onStep = (e: Event) => setStep((e as CustomEvent<string>).detail);
    window.addEventListener('mms-demo-step', onStep);
    engine
      .then(() => setReady(true))
      .catch((e) => setError(String(e?.message ?? e)));
    return () => window.removeEventListener('mms-demo-step', onStep);
  }, []);
  if (ready)
    return (
      <>
        <App />
        <DemoRibbon />
        <UpdateBar />
      </>
    );
  return (
    <div className="demo-boot">
      <div>
        <img src="/logo.png" alt="" />
        <h1>Demo mode</h1>
        {error ? (
          <>
            <p>The demo couldn’t start: {error}</p>
            <p style={{ marginTop: 12 }}>
              <button className="btn" onClick={resetDemo}>Start the demo again</button> <button className="btn" onClick={leaveDemo}>Leave demo mode</button>
            </p>
          </>
        ) : (
          <p>{step}… The first time takes a few seconds.</p>
        )}
      </div>
    </div>
  );
}

function DemoRibbon() {
  return (
    <div className="demo-ribbon" role="status">
      <span>
        <b>Demo mode</b><span className="long">, made-up data</span>
      </span>
      <button onClick={resetDemo}>Start over</button>
      <button onClick={leaveDemo}>Leave</button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      {isDemo() ? (
        <DemoBoot />
      ) : (
        <>
          <App />
          <UpdateBar />
        </>
      )}
    </BrowserRouter>
  </StrictMode>,
);
