import { useState } from "react";
import { DiagnosisReport } from "../src/schema/diagnosis.js";

// Every saved report, bundled at build time. Each one is validated with the same Zod schema the agent uses:
// anything that fails is listed as rejected and never rendered.
const files = import.meta.glob("../reports/*.json", { eager: true, import: "default" });
const reports = Object.entries(files)
  .map(([path, data]) => {
    const name = path.split("/").pop();
    const checked = DiagnosisReport.safeParse(data);
    return checked.success ? { name, report: checked.data } : { name, error: checked.error.issues[0]?.message };
  })
  .sort((a, b) => (b.report?.generatedAt ?? "").localeCompare(a.report?.generatedAt ?? ""));

const UNITS = { LCP: "ms", INP: "ms", CLS: "" };
const fmt = (m, v) => (v == null ? "—" : m === "CLS" ? v.toFixed(2) : `${Math.round(v).toLocaleString()} ${UNITS[m]}`);

export function App() {
  const valid = reports.filter((r) => r.report);
  const [selected, setSelected] = useState(valid[0]?.name);
  const current = valid.find((r) => r.name === selected)?.report;

  return (
    <div className="layout">
      <aside>
        <h2>Reports</h2>
        {reports.length === 0 && <p className="muted">No reports yet. Run: node scripts/run.js &lt;url&gt; mobile --multi</p>}
        {reports.map((r) =>
          r.report ? (
            <button key={r.name} className={r.name === selected ? "item active" : "item"} onClick={() => setSelected(r.name)}>
              <strong>{new URL(r.report.url).hostname}</strong> · {r.report.device}
              <span className="muted">{new Date(r.report.generatedAt).toLocaleString()}</span>
            </button>
          ) : (
            <div key={r.name} className="item rejected" title={r.error}>
              {r.name}
              <span>Rejected by schema: {r.error}</span>
            </div>
          )
        )}
      </aside>
      <main>{current ? <Report report={current} /> : <p className="muted">Select a report.</p>}</main>
    </div>
  );
}

function Report({ report }) {
  return (
    <>
      <header>
        <h1>{report.url}</h1>
        <p className="muted">
          {report.device} · generated {new Date(report.generatedAt).toLocaleString()}
        </p>
      </header>
      <div className="cards">
        {report.metrics.map((m) => (
          <Metric key={m.metric} m={m} />
        ))}
      </div>
    </>
  );
}

function Metric({ m }) {
  return (
    <section className={`card ${m.rating}`}>
      <div className="head">
        <h2>{m.metric}</h2>
        <span className="badge">{m.rating.replace("-", " ")}</span>
      </div>
      <p className="value">
        {fmt(m.metric, m.value)} <span className="muted">/ ≤ {fmt(m.metric, m.threshold)}</span>
      </p>
      <p className="muted">
        Source: {m.source === "field" ? "field (CrUX p75, real users)" : "lab (scripted Chrome run)"} · Confidence: {m.confidence}
      </p>
      <h3>Root cause</h3>
      <p>{m.rootCause}</p>
      <h3>Evidence</h3>
      <ul>
        {m.evidence.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
      <h3>Fix</h3>
      <p>{m.fix}</p>
    </section>
  );
}
