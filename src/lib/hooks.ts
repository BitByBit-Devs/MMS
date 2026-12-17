import { useCallback, useEffect, useRef, useState } from 'react';
import { get } from './api';

/** Loads JSON from the server; reloads when the path changes. */
export function useGet<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    setLoading(true);
    get<T>(path, ctl.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Runs an action with a busy flag; errors become toasts. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const run = useCallback(async <T,>(fn: () => Promise<T>, opts: { ok?: string; onError?: (e: Error) => void } = {}): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (opts.ok) toast(opts.ok);
      return r;
    } catch (e) {
      if (opts.onError) opts.onError(e as Error);
      else toast((e as Error).message, 'error');
      return undefined;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);
  return { busy, run };
}

// ------------------------------------------------------------------ toasts
type Toast = { id: number; text: string; kind: 'ok' | 'error' };
let toasts: Toast[] = [];
const subs = new Set<(t: Toast[]) => void>();
export function toast(text: string, kind: 'ok' | 'error' = 'ok') {
  const t = { id: Date.now() + Math.random(), text, kind };
  toasts = [...toasts, t];
  subs.forEach((s) => s(toasts));
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    subs.forEach((s) => s(toasts));
  }, kind === 'error' ? 6000 : 3200);
}
export function useToasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    subs.add(setList);
    return () => void subs.delete(setList);
  }, []);
  return list;
}
