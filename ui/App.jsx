import { useEffect, useState } from "react";
import { APP_NAME, METRICS, ORDER, RATING, fmt, sourceText, confidenceText, firstSentence, explain } from "./explain.js";
import { ZoneBar, TrendChart, PassRing } from "./charts.jsx";

// ---------- data ----------

// Talks to the local API in src/server/api.js. Every report it returns was already checked with the Zod schema.
const api = async (path, options = {}) => {
  const res = await fetch(`/api${path}`, { headers: { "content-type": "application/json" }, ...options });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
};

// The same page with or without a trailing slash counts as one site.
const norm = (u = "") => {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host.toLowerCase()}${x.pathname.replace(/\/$/, "")}${x.search}`;
  } catch {
    return u;
  }
};

const when = (iso) =>
  iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "unknown time";

const metricOf = (report, key) => report?.report?.metrics.find((m) => m.metric === key);

// ---------- routing: #/, #/site/<id>/<device>, #/details/<id>/<run>, #/sites ----------

const useRoute = () => {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("#")[0].split("/").map(decodeURIComponent);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
};
const go = (...parts) => { window.location.hash = "/" + parts.map(encodeURIComponent).join("/"); };

// ---------- app ----------

export function App() {
  const route = useRoute();
  const [sites, setSites] = useState(null);
  const [reports, setReports] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState(null);

  const loadSites = () => api("/sites").then(setSites).catch((e) => setError(e.message));
  const loadReports = () => api("/reports").then(setReports).catch((e) => setError(e.message));

  useEffect(() => { loadSites(); loadReports(); }, []);

  // Check the queue every 3 s; when a run finishes, reload the reports so the result appears.
  useEffect(() => {
    let finished = -1;
    const tick = async () => {
      const q = await api("/queue").catch(() => null);
      if (!q) return;
      setJobs(q);
      const done = q.filter((j) => j.status === "done" || j.status === "failed").length;
      if (done !== finished) { finished = done; loadReports(); }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => clearInterval(t);
  }, []);

  const ctx = {
    sites: sites ?? [],
    reports,
    jobs,
    run: (body) => api("/run", { method: "POST", body: JSON.stringify(body) }).then(() => api("/queue").then(setJobs)).catch((e) => setError(e.message)),
    reportsFor: (site, device) => reports.filter((r) => norm(r.url) === norm(site.url) && (!device || r.device === device)),
    activeJobs: (site) => jobs.filter((j) => j.siteId === site.id && (j.status === "queued" || j.status === "running")),
    addSite: async (input) => { const s = await api("/sites", { method: "POST", body: JSON.stringify(input) }); await loadSites(); return s; },
    saveSite: async (id, input) => { await api(`/sites/${id}`, { method: "PUT", body: JSON.stringify(input) }); await loadSites(); },
    removeSite: async (id) => { await api(`/sites/${id}`, { method: "DELETE" }); await loadSites(); },
  };

  const [page, a, b] = route;
  let body;
  if (sites === null) body = null;
  else if (page === "sites") body = <SitesPage ctx={ctx} />;
  else if (page === "details") body = <DetailsPage ctx={ctx} siteId={a} runName={b} />;
  else if (ctx.sites.length === 0) body = <Welcome ctx={ctx} />;
  else body = <Overview ctx={ctx} siteId={page === "site" ? a : ctx.sites[0].id} device={page === "site" ? b : undefined} />;

  return (
    <div className="shell">
      <nav className="topbar">
        <a className="brand" href="#/">
          <Logo /> <span>{APP_NAME}</span>
        </a>
        <div className="tabs">
          <a className={page !== "sites" ? "tab active" : "tab"} href="#/">Overview</a>
          <a className={page === "sites" ? "tab active" : "tab"} href="#/sites">Sites</a>
        </div>
        <div className="topbar-right">
          {jobs.some((j) => j.status === "running" || j.status === "queued") && <span className="live"><i /> Assessing…</span>}
        </div>
      </nav>
      {error && <div className="toast" onClick={() => setError(null)}>{error} <span>Dismiss</span></div>}
      <div className="page">{body}</div>
    </div>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="logo" aria-hidden="true">
      <rect width="32" height="32" rx="9" />
      <path d="M6 17h5l3-7 4 13 3-6h5" />
    </svg>
  );
}

// ---------- overview (home) ----------

function Overview({ ctx, siteId, device }) {
  const site = ctx.sites.find((s) => s.id === siteId) ?? ctx.sites[0];
  const dev = site.devices.includes(device) ? device : site.devices[0];
  const runs = ctx.reportsFor(site, dev);
  const okRuns = runs.filter((r) => r.ok);
  const latest = okRuns[0];
  const previous = okRuns[1];
  const lastFailed = runs[0] && !runs[0].ok ? runs[0] : null;
  const busy = ctx.activeJobs(site);

  const passing = latest ? latest.report.metrics.filter((m) => m.rating === "good").length : 0;
  const todo = latest
    ? latest.report.metrics.filter((m) => m.rating !== "good").sort((x, y) => (x.rating === "poor" ? -1 : 1) - (y.rating === "poor" ? -1 : 1))
    : [];

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Core Web Vitals</p>
          <h1>{site.label}</h1>
          <a className="url" href={site.url} target="_blank" rel="noreferrer">{site.url}</a>
        </div>
        <div className="controls">
          <select className="control" value={site.id} onChange={(e) => go("site", e.target.value, dev)} aria-label="Site">
            {ctx.sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          {site.devices.length > 1 && (
            <div className="segmented">
              {site.devices.map((d) => (
                <button key={d} className={d === dev ? "on" : ""} onClick={() => go("site", site.id, d)}>{d === "mobile" ? "Mobile" : "Desktop"}</button>
              ))}
            </div>
          )}
          <button className="primary" disabled={busy.length > 0} onClick={() => ctx.run({ siteId: site.id })}>
            {busy.length ? (busy.some((j) => j.status === "running") ? "Assessing…" : "Queued") : "Assess now"}
          </button>
        </div>
      </header>

      {busy.length > 0 && <div className="notice">Assessing this site. It takes about 1–2 minutes per device, and the results will appear here by themselves.</div>}
      {lastFailed && <div className="notice bad">The last run on {when(lastFailed.at)} failed: {lastFailed.errors?.[0]}</div>}

      {!latest ? (
        <div className="card empty">
          <h2>No results yet</h2>
          <p className="muted">Click "Assess now" to check how fast and stable this site is on {dev}.</p>
        </div>
      ) : (
        <>
          <section className="card summary">
            <PassRing passing={passing} total={3} />
            <div>
              <h2>{passing === 3 ? "All three vitals pass" : passing === 0 ? "None of the vitals pass yet" : `${passing} of 3 vitals pass`}</h2>
              <p className="muted">
                {dev === "mobile" ? "On phones" : "On desktop"} · checked {when(latest.at)}.{" "}
                {passing === 3 ? "Visitors get a fast, stable page." : `Google ranks pages higher when all three are good. ${todo.length === 1 ? "One fix" : `${todo.length} fixes`} below.`}
              </p>
            </div>
            <a className="link-btn" href={`#/details/${site.id}/${encodeURIComponent(latest.name)}`}>Technical details →</a>
          </section>

          <div className="kpis">
            {ORDER.map((key) => (
              <KpiTile key={key} metric={key} m={metricOf(latest, key)} prev={metricOf(previous, key)}
                points={okRuns.slice(0, 12).reverse().map((r) => ({ at: r.at, ...pick(metricOf(r, key)) })).filter((p) => p.value != null)} />
            ))}
          </div>

          <div className="grid-2">
            <section className="card">
              <div className="card-head"><h3>Where each vital stands</h3></div>
              <div className="stands">
                {ORDER.map((key) => {
                  const m = metricOf(latest, key);
                  return (
                    <div key={key} className="stand">
                      <div className="stand-name">{METRICS[key].name} <span className="muted">{key}</span></div>
                      <ZoneBar metric={key} value={m?.value} />
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <h3>Fix these first</h3>
                <a className="arrow" href={`#/details/${site.id}/${encodeURIComponent(latest.name)}`} aria-label="Technical details">↗</a>
              </div>
              {todo.length === 0 ? (
                <p className="muted">Nothing urgent. Keep an eye on the trend after each release.</p>
              ) : (
                <ol className="fixes">
                  {todo.map((m) => (
                    <li key={m.metric}>
                      <Chip rating={m.rating} />
                      <div>
                        <strong>{METRICS[m.metric].name}</strong>
                        <p>{firstSentence(m.fix)}</p>
                        <a href={`#/details/${site.id}/${encodeURIComponent(latest.name)}#${m.metric}`}>Why, and how →</a>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          <section className="card">
            <div className="card-head"><h3>Recent runs</h3><span className="muted">{dev === "mobile" ? "Mobile" : "Desktop"}</span></div>
            <RunsTable site={site} runs={runs.slice(0, 6)} />
          </section>
        </>
      )}
    </>
  );
}

const pick = (m) => (m ? { value: m.value, rating: m.rating } : { value: null });

function KpiTile({ metric, m, prev, points }) {
  const info = METRICS[metric];
  const change = m?.value != null && prev?.value ? ((m.value - prev.value) / prev.value) * 100 : null;
  return (
    <section className="card kpi">
      <div className="kpi-top">
        <span className="kpi-name">{info.name}</span>
        <span className="muted">{metric}</span>
      </div>
      <p className="kpi-q">{info.question}</p>
      <div className="kpi-value">{fmt(metric, m?.value)}</div>
      <div className="kpi-meta">
        {m && <Chip rating={m.rating} />}
        {change != null && Math.abs(change) >= 1 && (
          <span className={change < 0 ? "delta better" : "delta worse"}>
            {change < 0 ? "▼" : "▲"} {Math.abs(change).toFixed(0)}% <span className="muted">vs last run</span>
          </span>
        )}
      </div>
      <TrendChart metric={metric} points={points} height={70} compact />
    </section>
  );
}

function Chip({ rating }) {
  const r = RATING[rating];
  return <span className={`chip ${rating}`}><b>{r.icon}</b> {r.label}</span>;
}

function RunsTable({ site, runs }) {
  if (!runs.length) return <p className="muted">No runs yet.</p>;
  return (
    <table className="table">
      <thead>
        <tr><th>When</th>{ORDER.map((k) => <th key={k}>{METRICS[k].name}</th>)}<th /></tr>
      </thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.name}>
            <td>{when(r.at)}</td>
            {r.ok ? (
              ORDER.map((k) => {
                const m = metricOf(r, k);
                return <td key={k}><span className={`dotlabel ${m?.rating}`}><i />{fmt(k, m?.value)}</span></td>;
              })
            ) : (
              <td colSpan={3} className="bad-text">Run failed: {r.errors?.[0]}</td>
            )}
            <td className="right">{r.ok && <a href={`#/details/${site.id}/${encodeURIComponent(r.name)}`}>Details →</a>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- technical details ----------

function DetailsPage({ ctx, siteId, runName }) {
  const site = ctx.sites.find((s) => s.id === siteId);
  const run = ctx.reports.find((r) => r.name === runName);
  useEffect(() => {
    const id = window.location.hash.split("#")[2];
    if (id) document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }, [run]);
  if (!site || !run) return <div className="card empty"><h2>Report not found</h2><a href="#/">← Back to overview</a></div>;
  if (!run.ok) return <div className="card empty"><h2>This run failed</h2><p>{run.errors?.join(" · ")}</p><a href="#/">← Back</a></div>;

  const history = ctx.reportsFor(site, run.device).filter((r) => r.ok).slice(0, 20).reverse();

  return (
    <>
      <a className="back" href={`#/site/${site.id}/${run.device}`}>← {site.label} overview</a>
      <header className="page-head">
        <div>
          <p className="eyebrow">Technical details</p>
          <h1>Why each vital scored the way it did</h1>
          <p className="muted">{site.url} · {run.device === "mobile" ? "Mobile" : "Desktop"} · checked {when(run.at)}</p>
        </div>
        <div className="jump">
          {ORDER.map((k) => <a key={k} href={`#/details/${site.id}/${encodeURIComponent(run.name)}#${k}`}>{METRICS[k].name}</a>)}
        </div>
      </header>

      {ORDER.map((key) => {
        const m = metricOf(run, key);
        if (!m) return null;
        const info = METRICS[key];
        return (
          <section key={key} id={key} className="card detail">
            <div className="detail-head">
              <div>
                <p className="eyebrow">{key}</p>
                <h2>{info.name}</h2>
              </div>
              <div className="detail-value">
                <span>{fmt(key, m.value)}</span>
                <Chip rating={m.rating} />
              </div>
            </div>
            <ZoneBar metric={key} value={m.value} />

            <div className="detail-grid">
              <div>
                <h4>What this measures</h4>
                <p>{info.about}</p>
                <h4>What's going wrong</h4>
                <p>{m.rootCause}</p>
                <h4>How to fix it</h4>
                <p>{m.fix}</p>
                <h4>How sure we are</h4>
                <p className="muted">{sourceText(m.source)}. {confidenceText[m.confidence]} in the cause.</p>
              </div>
              <div>
                <h4>The evidence, explained</h4>
                <ol className="evidence">
                  {m.evidence.map((e, i) => {
                    const notes = explain(e);
                    return (
                      <li key={i}>
                        <p className="ev">{e}</p>
                        {notes.map((n, j) => <p key={j} className="ev-note">{n}</p>)}
                      </li>
                    );
                  })}
                </ol>
                <h4>Over time</h4>
                <TrendChart metric={key} points={history.map((r) => ({ at: r.at, ...pick(metricOf(r, key)) })).filter((p) => p.value != null)} />
                <p className="caption">Dashed line: the "good" limit ({fmt(key, info.good)}). Lower is better.</p>
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
}

// ---------- sites ----------

function SitesPage({ ctx }) {
  const [editing, setEditing] = useState(null);
  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Sites</p>
          <h1>Your sites</h1>
          <p className="muted">Add the pages you want to keep an eye on. Each check takes about 1–2 minutes per device.</p>
        </div>
        <div className="controls">
          <button className="primary" disabled={!ctx.sites.length} onClick={() => ctx.run({ all: true })}>Assess all</button>
        </div>
      </header>

      <div className="grid-sites">
        <section className="card">
          {ctx.sites.length === 0 ? (
            <p className="muted">No sites yet. Add one on the right.</p>
          ) : (
            <table className="table">
              <thead><tr><th>Site</th><th>Devices</th><th>Latest</th><th /></tr></thead>
              <tbody>
                {ctx.sites.map((s) => {
                  const latest = ctx.reportsFor(s)[0];
                  const busy = ctx.activeJobs(s);
                  return editing === s.id ? (
                    <tr key={s.id}><td colSpan={4}>
                      <SiteForm site={s} onCancel={() => setEditing(null)} onSave={async (input) => { await ctx.saveSite(s.id, input); setEditing(null); }} />
                    </td></tr>
                  ) : (
                    <tr key={s.id}>
                      <td><a className="site-link" href={`#/site/${s.id}`}><strong>{s.label}</strong><span className="muted">{s.url}</span></a></td>
                      <td>{s.devices.join(", ")}</td>
                      <td>
                        {busy.length ? <span className="live"><i /> {busy.some((j) => j.status === "running") ? "Assessing…" : "Queued"}</span>
                          : !latest ? <span className="muted">Not checked</span>
                          : !latest.ok ? <span className="bad-text">Last run failed</span>
                          : <span className="dots">{ORDER.map((k) => <span key={k} className={`dotlabel ${metricOf(latest, k)?.rating}`} title={`${METRICS[k].name}: ${fmt(k, metricOf(latest, k)?.value)}`}><i />{k}</span>)}</span>}
                      </td>
                      <td className="right actions">
                        <button className="ghost" disabled={busy.length > 0} onClick={() => ctx.run({ siteId: s.id })}>Assess</button>
                        <button className="ghost" onClick={() => setEditing(s.id)}>Edit</button>
                        <button className="ghost danger" onClick={() => confirm(`Remove ${s.label}? Its saved reports stay on disk.`) && ctx.removeSite(s.id)}>Remove</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        <section className="card">
          <div className="card-head"><h3>Add a site</h3></div>
          <SiteForm onSave={async (input) => { const s = await ctx.addSite(input); go("site", s.id); }} />
        </section>
      </div>
    </>
  );
}

function Welcome({ ctx }) {
  return (
    <section className="card welcome">
      <Logo />
      <h1>Welcome to {APP_NAME}</h1>
      <p className="muted">Find out why a page feels slow or jumpy, in plain language. Start by adding a site.</p>
      <SiteForm onSave={async (input) => { const s = await ctx.addSite(input); go("site", s.id); }} />
    </section>
  );
}

function SiteForm({ site, onSave, onCancel }) {
  const [label, setLabel] = useState(site?.label ?? "");
  const [url, setUrl] = useState(site?.url ?? "");
  const [devices, setDevices] = useState(site?.devices ?? ["mobile"]);
  const [error, setError] = useState(null);
  const toggle = (d) => setDevices((ds) => (ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d]));

  const submit = async (e) => {
    e.preventDefault();
    try {
      await onSave({ label, url, devices });
      if (!site) { setLabel(""); setUrl(""); setDevices(["mobile"]); }
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <form className="site-form" onSubmit={submit}>
      <label>Name<input placeholder="e.g. Shop home page" value={label} onChange={(e) => setLabel(e.target.value)} /></label>
      <label>Address<input placeholder="https://www.example.com/" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <div className="segmented">
        {["mobile", "desktop"].map((d) => (
          <button type="button" key={d} className={devices.includes(d) ? "on" : ""} onClick={() => toggle(d)}>{d === "mobile" ? "Mobile" : "Desktop"}</button>
        ))}
      </div>
      {error && <p className="bad-text small">{error}</p>}
      <div className="form-actions">
        <button className="primary" type="submit">{site ? "Save" : "Add site"}</button>
        {onCancel && <button type="button" className="ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
