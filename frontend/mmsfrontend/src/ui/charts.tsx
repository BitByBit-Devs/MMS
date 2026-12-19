/**
 * Small hand-made charts. Colours: validated categorical slots (blue, orange, aqua), used in
 * that fixed order. Every chart has a legend for 2+ series, a hover tooltip, and a table view.
 */
import { useEffect, useRef, useState } from 'react';
import { cedis, count } from '../lib/format';

export interface Series {
  key: string;
  label: string;
  color: string;
}
export interface Datum {
  label: string;
  /** shown in the tooltip title */
  title?: string;
  values: Record<string, number>;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
};

export function BarChart({ data, series, mode = 'stacked', height = 220, money, labelEvery }: { data: Datum[]; series: Series[]; mode?: 'stacked' | 'grouped'; height?: number; money?: boolean; labelEvery?: number }) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const fmt = (n: number) => (money ? cedis(n, { whole: true }) : count(n));
  const left = money ? 64 : 36, right = 8, top = 8, bottom = 26;
  const iw = w - left - right, ih = height - top - bottom;
  const totals = data.map((d) => (mode === 'stacked' ? series.reduce((s, x) => s + (d.values[x.key] ?? 0), 0) : Math.max(0, ...series.map((x) => d.values[x.key] ?? 0))));
  const max = niceMax(Math.max(0, ...totals));
  const y = (v: number) => top + ih - (v / max) * ih;
  const slot = iw / Math.max(1, data.length);
  const bw = Math.max(2, Math.min(36, slot * 0.7));
  const ticks = [0, max / 2, max];
  const every = labelEvery ?? Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 64))));
  if (!data.length) return <p className="muted small">Nothing to show yet.</p>;
  return (
    <div className="chart" ref={ref}>
      <div className="row between">
        {series.length > 1 ? (
          <div className="legend">
            {series.map((s) => (
              <span key={s.key}>
                <i style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </div>
        ) : (
          <span />
        )}
        <button type="button" className="linkish small" onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show as table'}
        </button>
      </div>
      {table ? (
        <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
          <table className="t">
            <thead>
              <tr>
                <th></th>
                {series.map((s) => (
                  <th key={s.key} className="r">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.label}>
                  <td>{d.title ?? d.label}</td>
                  {series.map((s) => (
                    <td key={s.key} className="r">
                      {fmt(d.values[s.key] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label="Chart" onMouseLeave={() => setHover(null)}>
            <g className="grid">
              {ticks.map((t) => (
                <line key={t} x1={left} x2={w - right} y1={y(t)} y2={y(t)} />
              ))}
            </g>
            <g className="axis">
              {ticks.map((t) => (
                <text key={t} x={left - 6} y={y(t) + 4} textAnchor="end">
                  {money ? (t >= 1000 ? `${t / 1000}k` : t) : count(t)}
                </text>
              ))}
              {data.map((d, i) =>
                i % every === 0 ? (
                  <text key={i} x={left + slot * i + slot / 2} y={height - 8} textAnchor="middle">
                    {d.label}
                  </text>
                ) : null,
              )}
            </g>
            {data.map((d, i) => {
              const cx = left + slot * i + slot / 2;
              let acc = 0;
              const gw = mode === 'grouped' ? bw / series.length : bw;
              return (
                <g key={i}>
                  {series.map((s, j) => {
                    const v = d.values[s.key] ?? 0;
                    if (v <= 0) return null;
                    let x: number, yTop: number, h: number;
                    if (mode === 'stacked') {
                      yTop = y(acc + v);
                      h = y(acc) - yTop - (acc > 0 ? 2 : 0);
                      acc += v;
                      x = cx - bw / 2;
                    } else {
                      yTop = y(v);
                      h = y(0) - yTop;
                      x = cx - bw / 2 + j * gw + (j > 0 ? 1 : 0);
                    }
                    const isTop = mode === 'grouped' || series.slice(j + 1).every((n) => !(d.values[n.key] > 0));
                    const r = isTop ? Math.min(4, gw / 2, h) : 0;
                    const ww = mode === 'grouped' ? gw - 1 : bw;
                    const path = `M${x},${yTop + h} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + ww - r} Q${x + ww},${yTop} ${x + ww},${yTop + r} V${yTop + h} Z`;
                    return <path key={s.key} d={path} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.55} />;
                  })}
                  <rect x={left + slot * i} y={top} width={slot} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
            <line className="base" x1={left} x2={w - right} y1={y(0)} y2={y(0)} />
          </svg>
          {hover !== null && data[hover] && (
            <div className="tip" style={{ left: Math.min(w - 170, Math.max(0, left + slot * hover + slot / 2 - 80)), top: 4 }}>
              <b>{data[hover].title ?? data[hover].label}</b>
              {series.map((s) => (
                <div key={s.key}>
                  <i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />
                  {s.label}: {fmt(data[hover].values[s.key] ?? 0)}
                </div>
              ))}
              {mode === 'stacked' && series.length > 1 && <div className="muted">Total: {fmt(totals[hover])}</div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Ranked horizontal bars with the value at the end. */
export function RankBars({ rows, out, max }: { rows: { label: string; value: number; sub?: string }[]; out?: boolean; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted small">Nothing recorded.</p>;
  return (
    <div className="bars-h">
      {rows.map((r) => (
        <div className="bar-row" key={r.label} title={r.sub}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
          <div className="track">
            <div className={`fill${out ? ' out' : ''}`} style={{ width: `${(r.value / top) * 100}%` }} />
          </div>
          <span className="num small">{cedis(r.value, { whole: true })}</span>
        </div>
      ))}
    </div>
  );
}

export const ATTENDANCE_SERIES: Series[] = [
  { key: 'men', label: 'Men', color: 'var(--series-1)' },
  { key: 'women', label: 'Women', color: 'var(--series-2)' },
  { key: 'children', label: 'Children', color: 'var(--series-3)' },
];
export const MONEY_SERIES: Series[] = [
  { key: 'income', label: 'Money in', color: 'var(--series-1)' },
  { key: 'expense', label: 'Money out', color: 'var(--series-2)' },
];
