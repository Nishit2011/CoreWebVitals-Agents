import { useState } from "react";
import { METRICS, ratingOf, fmt } from "./explain.js";

// Where a value sits on Google's good / needs work / poor scale. The scale ends at 1.5x the "poor" line.
export function ZoneBar({ metric, value }) {
  const { good, poor } = METRICS[metric];
  const max = poor * 1.5;
  const pct = (v) => Math.min(100, Math.max(0, (v / max) * 100));
  const zones = [
    { key: "good", from: 0, to: good, label: `Good ≤ ${fmt(metric, good)}` },
    { key: "needs-improvement", from: good, to: poor, label: "Needs work" },
    { key: "poor", from: poor, to: max, label: `Poor > ${fmt(metric, poor)}` },
  ];
  return (
    <div className="zonebar" role="img" aria-label={`${metric} ${fmt(metric, value)}: ${zones.map((z) => z.label).join(", ")}`}>
      <div className="zones">
        {zones.map((z) => (
          <div key={z.key} className={`zone ${z.key}`} style={{ width: `${pct(z.to) - pct(z.from)}%` }} />
        ))}
        {value != null && (
          <div className="marker" style={{ left: `${pct(value)}%` }}>
            <span>{fmt(metric, value)}</span>
          </div>
        )}
      </div>
      <div className="zone-labels">
        {zones.map((z) => (
          <span key={z.key} style={{ width: `${pct(z.to) - pct(z.from)}%` }}>{z.label}</span>
        ))}
      </div>
    </div>
  );
}

// A metric over time (oldest left). Dashed line = the "good" limit. Hover shows the run.
export function TrendChart({ metric, points, height = 140, compact = false }) {
  const [hover, setHover] = useState(null);
  const W = 400;
  const H = height;
  const pad = compact ? { l: 4, r: 4, t: 8, b: 8 } : { l: 44, r: 12, t: 12, b: 24 };
  const { good } = METRICS[metric];
  if (points.length === 0) return <div className="chart-empty">Nothing to chart yet</div>;

  const values = points.map((p) => p.value);
  const top = Math.max(good * 1.3, ...values) * 1.1;
  const x = (i) => pad.l + (points.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join(" ");
  const area = `${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = compact ? [] : [0, top / 2, top].map((v) => Math.round(v * 100) / 100);

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    setHover(best);
  };

  const h = hover != null ? points[hover] : null;
  return (
    <div className="trend">
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
        aria-label={`${metric} over ${points.length} runs`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} className="tick" textAnchor="end">{fmt(metric, t)}</text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={y(good)} y2={y(good)} className="limit" />
        <path d={area} className="area" />
        <path d={line} className="line" />
        {points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={hover === i ? 5 : compact ? 0 : 3} className={`dot ${p.rating}`} />
        ))}
        {h && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="crosshair" />}
      </svg>
      {h && (
        <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <strong>{fmt(metric, h.value)}</strong> · {ratingOf(h.rating).label}
          <div>{new Date(h.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
        </div>
      )}
    </div>
  );
}

// 0–3 vitals passing, as a ring.
export function PassRing({ passing, total }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const cls = passing === total ? "good" : passing === 0 ? "poor" : "needs-improvement";
  return (
    <svg viewBox="0 0 84 84" className="ring" role="img" aria-label={`${passing} of ${total} vitals pass`}>
      <circle cx="42" cy="42" r={r} className="ring-track" />
      {passing > 0 && <circle cx="42" cy="42" r={r} className={`ring-fill ${cls}`} strokeDasharray={`${(passing / total) * c} ${c}`} transform="rotate(-90 42 42)" />}
      <text x="42" y="48" textAnchor="middle" className="ring-text">{passing}/{total}</text>
    </svg>
  );
}
