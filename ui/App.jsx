import { Component, useEffect, useState } from "react";
import { APP_NAME, METRICS, ORDER, ratingOf, fmt, sourceText, confidenceText, firstSentence, explain } from "./explain.js";
import { ZoneBar, TrendChart, PassRing } from "./charts.jsx";
import { AgenticPage, AgenticBadge } from "./agentic.jsx";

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
export const go = (...parts) => { window.location.hash = "/" + parts.map(encodeURIComponent).join("/"); };

// ---------- app ----------

export function App() {
  const route = useRoute();
  const [sites, setSites] = useState(null);
  const [reports, setReports] = useState([]);
  const [agentic, setAgentic] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState(null);

  const loadSites = () => api("/sites").then(setSites).catch((e) => setError(e.message));
  const loadReports = () => {
    api("/agentic").then(setAgentic).catch(() => {});
    return api("/reports").then(setReports).catch((e) => setError(e.message));
  };

  useEffect(() => { loadSites(); loadReports(); }, []);

  // Sticky bars below the top bar need its real height (it wraps on phones).
  useEffect(() => {
    const bar = document.querySelector(".topbar");
    if (!bar) return;
    const set = () => document.documentElement.style.setProperty("--topbar-h", `${bar.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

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
    // Core Web Vitals jobs by default; pass "agentic" for Agentic Fitment audits.
    activeJobs: (site, kind = "cwv") => jobs.filter((j) => j.siteId === site.id && (j.kind ?? "cwv") === kind && (j.status === "queued" || j.status === "running")),
    agentic,
    agenticFor: (site) => agentic.filter((r) => norm(r.url) === norm(site.url)),
    runAgentic: (siteId) => api("/agentic", { method: "POST", body: JSON.stringify({ siteId }) }).then(() => api("/queue").then(setJobs)).catch((e) => setError(e.message)),
    addSite: async (input) => { const s = await api("/sites", { method: "POST", body: JSON.stringify(input) }); await loadSites(); return s; },
    saveSite: async (id, input) => { await api(`/sites/${id}`, { method: "PUT", body: JSON.stringify(input) }); await loadSites(); },
    removeSite: async (id) => { await api(`/sites/${id}`, { method: "DELETE" }); await loadSites(); },
  };

  const [page, a, b] = route;
  let body;
  if (sites === null) body = null;
  else if (page === "sites") body = <SitesPage ctx={ctx} />;
  else if (page === "details") body = <DetailsPage ctx={ctx} siteId={a} runName={b} />;
  else if (page === "agentic") body = <AgenticPage ctx={ctx} siteId={a} />;
  else if (page === "site") body = ctx.sites.length ? <Overview ctx={ctx} siteId={a} device={b} /> : <SitesPage ctx={ctx} />;
  else body = <Landing />;
  const section = page === "sites" || page === "agentic" ? "sites" : page === "site" || page === "details" ? "dashboard" : "home";

  return (
    <div className="shell">
      <nav className="topbar">
        <a className="brand" href="#/">
          <Logo /> <span>{APP_NAME}</span>
        </a>
        <div className="tabs">
          <a className={section === "home" ? "tab active" : "tab"} href="#/">Home</a>
          <a className={section === "dashboard" ? "tab active" : "tab"} href="#/site">Dashboard</a>
          <a className={section === "sites" ? "tab active" : "tab"} href="#/sites">Sites</a>
        </div>
        <div className="topbar-right">
          {jobs.some((j) => j.status === "running" || j.status === "queued")
            ? <span className="live"><i /> Assessing…</span>
            : section === "home" && <a className="primary small-btn" href="#/sites">Try now</a>}
        </div>
      </nav>
      {error && <div className="toast" onClick={() => setError(null)}>{error} <span>Dismiss</span></div>}
      <div className="page"><ErrorBoundary key={route.join("/")}>{body}</ErrorBoundary></div>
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
  useEffect(() => { if (siteId !== site.id) window.history.replaceState(null, "", `#/site/${site.id}`); }, [siteId, site.id]);
  const dev = site.devices.includes(device) ? device : site.devices[0];
  const runs = ctx.reportsFor(site, dev);
  const okRuns = runs.filter((r) => r.ok);
  const latest = okRuns[0];
  const previous = okRuns[1];
  const lastFailed = runs[0] && !runs[0].ok ? runs[0] : null;
  const busy = ctx.activeJobs(site);

  const passing = latest ? latest.report.metrics.filter((m) => m.rating === "good").length : 0;
  const unmeasured = latest ? latest.report.metrics.filter((m) => m.value == null || m.rating === "unknown") : [];
  const todo = latest
    ? latest.report.metrics.filter((m) => m.rating === "poor" || m.rating === "needs-improvement").sort((x, y) => (x.rating === "poor" ? -1 : 1) - (y.rating === "poor" ? -1 : 1))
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
          <SitePicker ctx={ctx} current={site} onPick={(id) => go("site", id)} />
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

      {busy.length > 0 && <AssessLoader site={site} jobs={busy} allJobs={ctx.jobs} />}
      {busy.length === 0 && lastFailed && <div className="notice bad">The last run on {when(lastFailed.at)} failed: {lastFailed.errors?.[0]}</div>}

      {!latest ? (busy.length > 0 ? null :
        <div className="card empty">
          <h2>No results yet</h2>
          <p className="muted">Click "Assess now" to check how fast and stable this site is on {dev}.</p>
        </div>
      ) : (
        <>
          {unmeasured.length > 0 && (
            <div className="notice warn">
              We couldn't measure {unmeasured.map((m) => METRICS[m.metric].name.toLowerCase()).join(" and ")} on this run. Google has no real-visitor data for this
              exact address, and the test browser didn't get a usable page (big sites sometimes show automated browsers a "are you a robot?" check instead).
              Try the site's main address, for example with "www.", or see the technical details for what the agent found.
            </div>
          )}
          <section className="card summary">
            <PassRing passing={passing} total={3} />
            <div>
              <h2>{passing === 3 ? "All three vitals pass" : passing === 0 ? "None of the vitals pass yet" : `${passing} of 3 vitals pass`}</h2>
              <p className="muted">
                {dev === "mobile" ? "On phones" : "On desktop"} · checked {when(latest.at)}.{" "}
                {passing === 3 ? "Visitors get a fast, stable page."
                  : todo.length === 0 ? "Nothing to fix among the vitals we could measure."
                  : `Google ranks pages higher when all three are good. ${todo.length === 1 ? "One fix" : `${todo.length} fixes`} below.`}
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

const RATING_KEYS = ["good", "needs-improvement", "poor"];

function Chip({ rating }) {
  const r = ratingOf(rating);
  return <span className={`chip ${RATING_KEYS.includes(rating) ? rating : "unknown"}`}><b>{r.icon}</b> {r.label}</span>;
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

  // Highlight the tab of the section currently under the sticky bar.
  const [active, setActive] = useState("LCP");
  useEffect(() => {
    const onScroll = () => {
      const line = (document.querySelector(".jump-bar")?.getBoundingClientRect().bottom ?? 150) + 24;
      const passed = ORDER.filter((k) => (document.getElementById(k)?.getBoundingClientRect().top ?? Infinity) < line);
      setActive(passed.at(-1) ?? ORDER[0]);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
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
      </header>

      <div className="jump-bar">
        <div className="jump">
          {ORDER.map((k) => {
            const href = `#/details/${site.id}/${encodeURIComponent(run.name)}#${k}`;
            // Scroll in place: changing the hash would count as a new page and jump back to the top.
            const jump = (e) => {
              e.preventDefault();
              document.getElementById(k)?.scrollIntoView({ behavior: "smooth", block: "start" });
              window.history.replaceState(null, "", href);
            };
            return <a key={k} href={href} onClick={jump} className={active === k ? "on" : ""}>{METRICS[k].name}</a>;
          })}
        </div>
      </div>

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
          <h1>{ctx.sites.length ? "Your sites" : "Add your first site"}</h1>
          <p className="muted">Add a page you want to check. We'll start assessing it straight away; each check takes about 1–2 minutes per device.</p>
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
              <thead><tr><th>Site</th><th>Core Web Vitals</th><th>Agent fitment</th><th /></tr></thead>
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
                      <td><a className="site-link" href={`#/site/${s.id}`}><Avatar site={s} /><span><strong>{s.label}</strong><span className="muted">{s.url} · {s.devices.join(", ")}</span></span></a></td>
                      <td>
                        {busy.length ? <span className="live"><i /> {busy.some((j) => j.status === "running") ? "Assessing…" : "Queued"}</span>
                          : !latest ? <span className="muted">Not checked</span>
                          : !latest.ok ? <span className="bad-text">Last run failed</span>
                          : <span className="dots">{ORDER.map((k) => <span key={k} className={`dotlabel ${metricOf(latest, k)?.rating}`} title={`${METRICS[k].name}: ${fmt(k, metricOf(latest, k)?.value)}`}><i />{k}</span>)}</span>}
                      </td>
                      <td><AgenticBadge ctx={ctx} site={s} /></td>
                      <td className="right actions">
                        <button className="ghost" disabled={busy.length > 0} onClick={() => ctx.run({ siteId: s.id })}>Assess</button>
                        <button className="agentic-btn" onClick={() => {
                          if (!ctx.agenticFor(s).length && !ctx.activeJobs(s, "agentic").length) ctx.runAgentic(s.id);
                          go("agentic", s.id);
                        }}>Agentic Fitment</button>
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
          <SiteForm onSave={async (input) => { const s = await ctx.addSite(input); ctx.run({ siteId: s.id }); go("site", s.id); }} submitLabel="Add and assess" />
        </section>
      </div>
    </>
  );
}

function SiteForm({ site, onSave, onCancel, submitLabel = "Add site" }) {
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
        <button className="primary" type="submit">{site ? "Save" : submitLabel}</button>
        {onCancel && <button type="button" className="ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

// ---------- landing ----------

const SAMPLE = [
  { metric: "LCP", value: 3400, rating: "needs-improvement", trend: [4300, 4100, 3900, 3600, 3400] },
  { metric: "INP", value: 140, rating: "good", trend: [260, 220, 190, 160, 140] },
  { metric: "CLS", value: 0.04, rating: "good", trend: [0.22, 0.18, 0.12, 0.07, 0.04] },
];

function Landing() {
  const how = () => document.getElementById("how")?.scrollIntoView({ behavior: "smooth" });
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <span className="pill-badge"><i /> AI diagnosis for Core Web Vitals</span>
          <h1>Find out why your site feels slow.<br /><span className="grad">And exactly how to fix it.</span></h1>
          <p className="lead">
            {APP_NAME} opens your page in a real Chrome browser, reads Google's data from real visitors, and has AI specialists
            pinpoint what makes it load slowly, react sluggishly or jump around. Then it tells you what to fix first, in plain language.
          </p>
          <div className="hero-cta">
            <a className="primary big" href="#/sites">Try now →</a>
            <button className="ghost big" onClick={how}>See how it works</button>
          </div>
          <p className="fine">Free to run on your own machine · about 1–2 minutes per check</p>
        </div>
        <div className="hero-visual" aria-label="Example report">
          <div className="mock">
            <div className="mock-head">
              <div className="mock-dots"><i /><i /><i /></div>
              <span>Example report · shop.example</span>
            </div>
            <div className="mock-summary">
              <PassRing passing={2} total={3} />
              <div>
                <strong>2 of 3 vitals pass</strong>
                <p className="muted">Fix first: the hero image is lazy-loaded, so it starts downloading late.</p>
              </div>
            </div>
            <div className="mock-tiles">
              {SAMPLE.map((m) => (
                <div key={m.metric} className="mock-tile">
                  <span className="muted">{METRICS[m.metric].name}</span>
                  <strong>{fmt(m.metric, m.value)}</strong>
                  <Chip rating={m.rating} />
                  <TrendChart metric={m.metric} height={150} compact
                    points={m.trend.map((v, i) => ({ at: new Date(Date.now() - (4 - i) * 864e5).toISOString(), value: v, rating: v <= METRICS[m.metric].good ? "good" : v <= METRICS[m.metric].poor ? "needs-improvement" : "poor" }))} />
                </div>
              ))}
            </div>
          </div>
          <div className="glow" />
        </div>
      </section>

      <section className="strip">
        <div><strong>3</strong><span>vitals Google uses to rank pages</span></div>
        <div><strong>2</strong><span>sources: real visitors + a real Chrome run</span></div>
        <div><strong>1–2 min</strong><span>for a full diagnosis</span></div>
      </section>

      <section className="features">
        <h2>Not just a score. The reason behind it.</h2>
        <p className="lead center">Most speed tools stop at a number. {APP_NAME} works out the cause and backs it with evidence.</p>
        <div className="feature-grid">
          <Feature icon="◎" title="Pinpoints the real cause">
            Breaks slow loading into its parts (server, download, rendering), finds the script that blocks a tap, and names the element that jumps.
          </Feature>
          <Feature icon="Aa" title="Explains it in plain words">
            Every finding comes with what it means and why it matters. The technical evidence is one click away when your developers need it.
          </Feature>
          <Feature icon="↑" title="Tells you what to fix first">
            The worst problem goes to the top, with a concrete fix, so you spend time where it moves the needle.
          </Feature>
          <Feature icon="∿" title="Tracks every run">
            Each check is saved, so you can see whether a release made things better or worse.
          </Feature>
        </div>
      </section>

      <section id="how" className="how">
        <h2>How it works</h2>
        <div className="steps">
          <Step n="1" title="Add your site">Paste a page address and choose phone, desktop or both.</Step>
          <Step n="2" title="We assess it">Real-visitor data from Google, three test loads in Chrome, test taps on buttons, then AI specialists for each vital.</Step>
          <Step n="3" title="You get a clear plan">A one-page summary, the top fixes, and a technical page with every piece of evidence explained.</Step>
        </div>
      </section>

      <section className="cta-band">
        <div>
          <h2>Ready to check your site?</h2>
          <p className="muted">Add a page and get your first diagnosis in about two minutes.</p>
        </div>
        <a className="primary big" href="#/sites">Try now →</a>
      </section>
    </div>
  );
}

function Feature({ icon, title, children }) {
  return (
    <div className="feature">
      <span className="feature-icon">{icon}</span>
      <h3>{title}</h3>
      <p className="muted">{children}</p>
    </div>
  );
}

function Step({ n, title, children }) {
  return (
    <div className="step">
      <span className="step-n">{n}</span>
      <h3>{title}</h3>
      <p className="muted">{children}</p>
    </div>
  );
}

// ---------- site picker ----------

const host = (u) => { try { return new URL(u).host; } catch { return u; } };

function Avatar({ site }) {
  const hue = [...site.id].reduce((h, c) => h + c.charCodeAt(0), 0) % 360;
  return <span className="avatar" style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 60) % 360} 70% 45%))` }}>{site.label.slice(0, 1).toUpperCase()}</span>;
}

function SitePicker({ ctx, current, onPick }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!e.target.closest?.(".picker")) setOpen(false); };
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const status = (s) => {
    const latest = ctx.reportsFor(s)[0];
    if (ctx.activeJobs(s).length) return <span className="live small"><i /> Assessing</span>;
    if (!latest) return <span className="muted small">Not checked</span>;
    if (!latest.ok) return <span className="bad-text small">Failed</span>;
    return <span className="dots">{ORDER.map((k) => <span key={k} className={`dotlabel ${metricOf(latest, k)?.rating}`}><i /></span>)}</span>;
  };

  return (
    <div className="picker">
      <button className="picker-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Avatar site={current} />
        <span className="picker-text"><strong>{current.label}</strong><span>{host(current.url)}</span></span>
        <span className="chev">⌄</span>
      </button>
      {open && (
        <div className="picker-menu" role="listbox">
          <p className="picker-title">Your sites</p>
          {ctx.sites.map((s) => (
            <button key={s.id} role="option" aria-selected={s.id === current.id} className={s.id === current.id ? "picker-item on" : "picker-item"}
              onClick={() => { setOpen(false); onPick(s.id); }}>
              <Avatar site={s} />
              <span className="picker-text"><strong>{s.label}</strong><span>{host(s.url)}</span></span>
              {status(s)}
            </button>
          ))}
          <a className="picker-add" href="#/sites" onClick={() => setOpen(false)}>＋ Add a site</a>
        </div>
      )}
    </div>
  );
}

// ---------- loader while a run is going ----------

// What a run does, in order, with roughly when each part starts (seconds). The API only reports queued/running,
// so the active step is an estimate from the elapsed time.
const STAGES = [
  { at: 0, text: "Fetching real-visitor data from Google (Chrome UX Report)" },
  { at: 4, text: "Loading the page 3 times in Chrome, from a cold start" },
  { at: 18, text: "Tapping buttons and links to test responsiveness" },
  { at: 30, text: "AI specialists diagnosing loading, responsiveness and stability" },
  { at: 75, text: "Checking the answers and writing your report" },
];

function AssessLoader({ site, jobs, allJobs }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const running = jobs.find((j) => j.status === "running");
  const queuedAhead = allJobs.filter((j) => j.status === "running" || j.status === "queued").findIndex((j) => j.siteId === site.id);
  const secs = running?.startedAt ? Math.max(0, Math.floor((now - Date.parse(running.startedAt)) / 1000)) : 0;
  const active = STAGES.reduce((i, s, k) => (secs >= s.at ? k : i), 0);
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  return (
    <section className="card loader" aria-live="polite">
      <div className="loader-head">
        <div className="pulse-line" aria-hidden="true">
          <svg viewBox="0 0 120 32"><path d="M0 16h30l6-12 10 24 8-18 6 6h60" /></svg>
        </div>
        <div>
          <h2>{running ? `Assessing ${site.label} on ${running.device}` : "Waiting in line"}</h2>
          <p className="muted">
            {running
              ? `${mmss} elapsed · usually 1–2 minutes. You can leave this page; the results will be here when you come back.`
              : `Another site is being assessed first (${queuedAhead} ahead of this one). Runs go one at a time so the timings stay accurate.`}
          </p>
        </div>
      </div>
      {running && (
        <>
          <div className="progress"><div style={{ width: `${Math.min(95, (secs / 100) * 100)}%` }} /></div>
          <ol className="stages">
            {STAGES.map((s, i) => (
              <li key={i} className={i < active ? "done" : i === active ? "now" : ""}>
                <span className="stage-dot">{i < active ? "✓" : ""}</span>{s.text}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

// ---------- safety net ----------

// If one page crashes on unexpected data, show a message instead of a blank screen.
class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card empty">
        <h2>Something went wrong showing this page</h2>
        <p className="muted">{String(this.state.error.message ?? this.state.error)}</p>
        <a href="#/sites">← Back to your sites</a>
      </div>
    );
  }
}
