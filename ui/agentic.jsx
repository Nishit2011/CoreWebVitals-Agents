import { useEffect, useState } from "react";

// Agentic Fitment dashboard: how easily AI agents can reach, read and use a site, and what it costs them.
// The audit runs in code (src/agentic/audit.js); this page only shows its validated report.

const go = (...parts) => { window.location.hash = "/" + parts.map(encodeURIComponent).join("/"); };
const when = (iso) =>
  iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "unknown time";
const kb = (b) => (b == null ? "—" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const num = (n) => (n == null ? "—" : n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());
const band = (score) => (score == null ? "unknown" : score >= 80 ? "good" : score >= 60 ? "needs-improvement" : "poor");

const STATUS = {
  pass: { label: "Pass", icon: "✓", cls: "good" },
  warn: { label: "Could be better", icon: "!", cls: "needs-improvement" },
  fail: { label: "Problem", icon: "✕", cls: "poor" },
  info: { label: "For info", icon: "i", cls: "unknown" },
};
const PURPOSE = { user: "Answers a user's question live", search: "AI search index", training: "Model training" };
const LIVE = { ok: "Got the page", blocked: "Blocked", challenge: "Bot challenge", paywall: "Asked to pay", error: "Error" };

// Score pill for the Sites table.
export function AgenticBadge({ ctx, site }) {
  const busy = ctx.activeJobs(site, "agentic");
  const latest = ctx.agenticFor(site)[0];
  if (busy.length) return <span className="live"><i /> Checking…</span>;
  if (!latest) return <span className="muted">Not checked</span>;
  if (!latest.ok) return <span className="bad-text">Check failed</span>;
  const s = latest.report.score;
  return <a className={`score-pill ${band(s)}`} href={`#/agentic/${site.id}`}>{s ?? "—"}<span>/100</span></a>;
}

export function AgenticPage({ ctx, siteId }) {
  const site = ctx.sites.find((s) => s.id === siteId);
  const [openName, setOpenName] = useState(null);
  if (!site) return <div className="card empty"><h2>Site not found</h2><a href="#/sites">← Back to your sites</a></div>;

  const runs = ctx.agenticFor(site);
  const busy = ctx.activeJobs(site, "agentic");
  const latestOk = runs.find((r) => r.ok);
  const open = runs.find((r) => r.name === openName) ?? latestOk;
  const lastFailed = runs[0] && !runs[0].ok ? runs[0] : null;

  return (
    <>
      <a className="back" href="#/sites">← Your sites</a>
      <header className="page-head">
        <div>
          <p className="eyebrow">Agentic fitment</p>
          <h1>{site.label}</h1>
          <a className="url" href={site.url} target="_blank" rel="noreferrer">{site.url}</a>
        </div>
        <div className="controls">
          {runs.filter((r) => r.ok).length > 1 && (
            <select className="control" value={open?.name ?? ""} onChange={(e) => setOpenName(e.target.value)} aria-label="Earlier checks">
              {runs.filter((r) => r.ok).map((r) => <option key={r.name} value={r.name}>{when(r.at)} · {r.report.score}/100</option>)}
            </select>
          )}
          <button className="primary" disabled={busy.length > 0} onClick={() => ctx.runAgentic(site.id)}>
            {busy.length ? "Checking…" : runs.length ? "Check again" : "Check now"}
          </button>
        </div>
      </header>

      {busy.length > 0 && <AgenticLoader site={site} job={busy[0]} />}
      {busy.length === 0 && lastFailed && <div className="notice bad">The last check on {when(lastFailed.at)} failed: {lastFailed.errors?.[0]}</div>}
      {!open && busy.length === 0 && (
        <div className="card empty">
          <h2>Not checked yet</h2>
          <p className="muted">Find out whether AI assistants and agents can reach, read and use this site. It takes about 20–40 seconds.</p>
        </div>
      )}
      {open && <AgenticReportView report={open.report} />}
    </>
  );
}

// ---------- loader: these are the audit's real stages, reported by the server ----------

const STAGES = [
  ["fetch", "Fetching the page like a normal browser"],
  ["files", "Reading robots.txt, sitemap, llms.txt and agent files"],
  ["agents", "Knocking as ChatGPT, Claude, Perplexity and other AI agents"],
  ["render", "Loading the page in Chrome to see what browser agents see"],
  ["score", "Scoring and writing the fixes"],
];

function AgenticLoader({ site, job }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const secs = job.startedAt ? Math.max(0, Math.floor((now - Date.parse(job.startedAt)) / 1000)) : 0;
  const active = Math.max(0, STAGES.findIndex(([id]) => id === job.stage));
  return (
    <section className="card loader" aria-live="polite">
      <div className="loader-head">
        <div className="pulse-line" aria-hidden="true"><svg viewBox="0 0 120 32"><path d="M0 16h30l6-12 10 24 8-18 6 6h60" /></svg></div>
        <div>
          <h2>{job.status === "running" ? `Checking how agent-friendly ${site.label} is` : "Waiting in line"}</h2>
          <p className="muted">{job.status === "running" ? `${secs}s elapsed · usually 20–40 seconds.` : "Another check is running first. Checks go one at a time so timings stay fair."}</p>
        </div>
      </div>
      {job.status === "running" && (
        <ol className="stages">
          {STAGES.map(([id, text], i) => (
            <li key={id} className={i < active ? "done" : i === active ? "now" : ""}>
              <span className="stage-dot">{i < active ? "✓" : ""}</span>{text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------- the report ----------

function AgenticReportView({ report }) {
  const [showAll, setShowAll] = useState(false);
  const all = report.categories.flatMap((c) => c.checks.map((k) => ({ ...k, categoryName: c.name })));
  const fixes = all.filter((k) => k.status === "fail" || k.status === "warn").sort((x, y) => y.impact - x.impact);
  const helpers = report.bots.filter((b) => b.purpose !== "training");
  const helpersIn = helpers.filter((b) => b.robots === "allowed" && (!b.live || b.live.outcome === "ok")).length;

  return (
    <>
      <section className="card summary">
        <ScoreRing score={report.score} />
        <div>
          <h2>{report.grade}</h2>
          <p className="muted">
            {helpersIn === helpers.length
              ? "AI assistants and AI search can reach this page."
              : `${helpers.length - helpersIn} of ${helpers.length} AI assistants and AI search agents are kept out.`}{" "}
            {fixes.length ? `${fixes.length} things to improve, worth up to ${Math.round(fixes.reduce((s, k) => s + k.impact, 0))} points.` : "Nothing to fix."}
            {" "}Checked {when(report.generatedAt)}.
          </p>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head"><h3>Score by area</h3></div>
          <div className="cat-bars">
            {report.categories.map((c) => (
              <div key={c.id} className="cat-row">
                <div className="cat-text"><strong>{c.name}</strong><span className="muted">{c.question}</span></div>
                <div className="cat-bar" role="img" aria-label={`${c.name}: ${c.score ?? "not scored"} of 100`}>
                  <div className={`cat-fill ${band(c.score)}`} style={{ width: `${c.score ?? 0}%` }} />
                </div>
                <span className="cat-score">{c.score ?? "—"}</span>
              </div>
            ))}
          </div>
          <p className="caption">Overall score = weighted average: access 30%, discoverability 20%, readability 20%, usability 15%, agentic tax 15%.</p>
        </section>

        <section className="card">
          <div className="card-head"><h3>Agentic tax</h3><span className="muted">what one visit costs an agent</span></div>
          <TaxTiles tax={report.tax} />
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h3>Why the score is lower, and how to fix it</h3>
          <span className="muted">biggest wins first</span>
        </div>
        {fixes.length === 0 ? <p className="muted">Every check passed.</p> : (
          <ol className="ag-fixes">
            {(showAll ? fixes : fixes.slice(0, 5)).map((k) => (
              <li key={k.id}>
                <div className="ag-fix-head">
                  <StatusChip status={k.status} />
                  <strong>{k.title}</strong>
                  <span className="muted small">{k.categoryName}</span>
                  {k.impact > 0 && <span className="gain">+{k.impact} pts</span>}
                </div>
                <p className="ag-finding">{k.finding}</p>
                <p className="muted">{k.why}</p>
                <p><b>Fix:</b> {k.fix}</p>
                {k.snippet && <pre className="snippet"><code>{k.snippet}</code></pre>}
              </li>
            ))}
          </ol>
        )}
        {fixes.length > 5 && (
          <button className="ghost show-more" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show only the top 5" : `Show ${fixes.length - 5} more`}
          </button>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h3>Which AI agents get in</h3><span className="muted">robots.txt rules and a live request as each agent</span></div>
        <div className="table-scroll"><table className="table">
          <thead><tr><th>Agent</th><th>Used for</th><th>robots.txt</th><th>Live request</th></tr></thead>
          <tbody>
            {report.bots.map((b) => (
              <tr key={b.token}>
                <td><strong>{b.token}</strong><div className="muted small">{b.owner}</div></td>
                <td>{PURPOSE[b.purpose]}</td>
                <td><span className={`dotlabel ${b.robots === "allowed" ? "good" : b.purpose === "training" ? "unknown" : "poor"}`}><i />{b.robots === "allowed" ? "Allowed" : "Blocked"}</span>
                  {b.robotsRule && <div className="muted small">{b.robotsRule}</div>}</td>
                <td>{b.live
                  ? <span className={`dotlabel ${b.live.outcome === "ok" ? "good" : b.live.outcome === "paywall" ? "needs-improvement" : "poor"}`}><i />{LIVE[b.live.outcome]}<span className="muted small">&nbsp;· {b.live.detail}</span></span>
                  : <span className="muted small">Not tested (robots.txt only)</span>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="caption">Live requests use each agent's public user-agent from this computer. Real crawlers are also verified by IP address, so a site may treat them a little differently.</p>
      </section>

      <section className="card">
        <div className="card-head"><h3>All checks</h3></div>
        {report.categories.map((c) => (
          <details key={c.id} className="check-group">
            <summary><strong>{c.name}</strong><span className="muted">{c.checks.filter((k) => k.status === "pass").length} of {c.checks.filter((k) => k.status !== "info").length} passed</span><span className="cat-score">{c.score ?? "—"}</span></summary>
            <ul className="check-list">
              {c.checks.map((k) => (
                <li key={k.id}><StatusChip status={k.status} /><div><strong>{k.title}</strong><p className="muted">{k.finding}</p></div></li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </>
  );
}

function TaxTiles({ tax }) {
  const usefulShare = tax.htmlTokens ? tax.textTokens / tax.htmlTokens : null;
  const tiles = [
    { label: "Tokens to read the HTML", value: num(tax.htmlTokens), note: `${kb(tax.htmlBytes)} of HTML` },
    { label: "Of which is real content", value: usefulShare == null ? "—" : `${Math.round(usefulShare * 100)}%`, note: `${num(tax.textTokens)} token${tax.textTokens === 1 ? "" : "s"} of text`, bad: usefulShare != null && usefulShare < 0.05 },
    { label: "Readable without JavaScript", value: tax.noJsShare == null ? "—" : `${Math.round(tax.noJsShare * 100)}%`, note: "of what a browser shows", bad: tax.noJsShare != null && tax.noJsShare < 0.3 },
    { label: "First byte", value: tax.ttfbMs == null ? "—" : `${tax.ttfbMs} ms`, note: `${tax.redirects} redirect${tax.redirects === 1 ? "" : "s"}`, bad: tax.ttfbMs > 1800 },
    { label: "Browser agent download", value: kb(tax.transferBytes), note: tax.requests == null ? "" : `${tax.requests} requests`, bad: tax.transferBytes > 5 * 1048576 },
    { label: "Markdown for agents", value: tax.markdownAvailable ? "Yes" : "No", note: tax.markdownAvailable ? "cheap text version" : "HTML only" },
  ];
  return (
    <div className="tax-grid">
      {tiles.map((t) => (
        <div key={t.label} className={t.bad ? "tax-tile bad" : "tax-tile"}>
          <span className="muted small">{t.label}</span>
          <strong>{t.value}</strong>
          <span className="muted small">{t.note}</span>
        </div>
      ))}
    </div>
  );
}

function StatusChip({ status }) {
  const s = STATUS[status];
  return <span className={`chip ${s.cls}`}><b>{s.icon}</b> {s.label}</span>;
}

function ScoreRing({ score }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 84 84" className="ring" role="img" aria-label={`Agentic fitment score ${score ?? "unknown"} of 100`}>
      <circle cx="42" cy="42" r={r} className="ring-track" />
      {score > 0 && <circle cx="42" cy="42" r={r} className={`ring-fill ${band(score)}`} strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 42 42)" />}
      <text x="42" y="48" textAnchor="middle" className="ring-text">{score ?? "—"}</text>
    </svg>
  );
}
