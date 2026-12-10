import * as Trace from "@paulirish/trace_engine";
import { polyfillDOMRect } from "@paulirish/trace_engine/analyze-trace.mjs";

polyfillDOMRect(); // trace_engine expects the browser's DOMRect

const ms = (us) => Math.round(us / 1000); // trace timestamps are in microseconds

// For an image LCP: how it was discovered. lazyLoaded: true or inInitialHtml/fetchpriorityHigh: false = likely load delay.
const discovery = (c) => c && {
  inInitialHtml: c.requestDiscoverable?.value ?? null,
  lazyLoaded: c.eagerlyLoaded?.value == null ? null : !c.eagerlyLoaded.value, // positive wording: models misread double negatives
  fetchpriorityHigh: c.priorityHinted?.value ?? null,
};

// Turn raw trace events into a small set of facts. The LLM never sees the events.
export async function summarizeTrace(traceEvents, describeNode = async () => null) {
  const model = Trace.TraceModel.Model.createWithAllHandlers();
  await model.parse(traceEvents);
  const parsed = model.parsedTrace();
  const nav = [...parsed.insights.values()].find((s) => s.navigation) ?? [...parsed.insights.values()][0];
  const insights = nav.model;
  const t0 = nav.bounds.min;

  // LCP: element + sub-parts
  const lcpI = insights.LCPBreakdown;
  const sp = lcpI?.subparts ?? {};
  const part = (p) => (p ? Math.round(p.range / 1000) : null);
  const lcp = {
    valueMs: lcpI?.lcpMs != null ? Math.round(lcpI.lcpMs) : null,
    element: await describeNode(lcpI?.lcpEvent?.args?.data?.nodeId),
    isImage: Boolean(lcpI?.lcpRequest),
    imageUrl: lcpI?.lcpRequest?.args?.data?.url ?? null,
    imageDiscovery: discovery(insights.LCPDiscovery?.checklist),
    subpartsMs: { ttfb: part(sp.ttfb), loadDelay: part(sp.loadDelay), loadDuration: part(sp.loadDuration), renderDelay: part(sp.renderDelay) },
  };

  // CLS: worst cluster, its shifts and their culprits
  const clsI = insights.CLSCulprits;
  const worst = clsI?.worstCluster;
  const shifts = [];
  for (const s of worst?.events ?? []) {
    const nodes = [];
    for (const n of (s.args.data?.impacted_nodes ?? []).slice(0, 4)) nodes.push(await describeNode(n.node_id));
    const rc = clsI.shifts.get(s);
    shifts.push({
      atMs: ms(s.ts - t0),
      score: Number((s.args.data?.weighted_score_delta ?? 0).toFixed(4)),
      movedElements: nodes.filter(Boolean),
      likelyCauses: [
        ...(rc?.unsizedImages ?? []).map((u) => `unsized image ${u.paintImageEvent?.args?.data?.url ?? ""}`.trim()),
        ...(rc?.webFonts ?? []).map((f) => `web font ${f.args?.data?.url ?? ""}`.trim()),
        ...(rc?.iframes ?? []).map(() => "injected iframe"),
        ...(rc?.nonCompositedAnimations ?? []).map(() => "non-composited animation"),
      ],
    });
  }
  shifts.sort((a, b) => b.score - a.score);
  const cls = {
    value: Number((parsed.data.LayoutShifts.sessionMaxScore ?? 0).toFixed(4)),
    worstClusterScore: worst ? Number(worst.clusterCumulativeScore.toFixed(4)) : 0,
    topShifts: shifts.slice(0, 5),
  };

  // Long tasks (> 50 ms) on the page's main thread, with the scripts that ran in them
  const mainPid = lcpI?.lcpEvent?.pid ?? nav.navigation?.pid;
  const mainTid = traceEvents.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain" && e.pid === mainPid)?.tid;
  const main = traceEvents.filter((e) => e.ph === "X" && e.pid === mainPid && (mainTid == null || e.tid === mainTid));
  const longTasks = main
    .filter((e) => e.name === "RunTask" && e.dur > 50_000)
    .map((t) => {
      const scripts = new Set(
        main.filter((e) => e.ts >= t.ts && e.ts < t.ts + t.dur && (e.name === "FunctionCall" || e.name === "EvaluateScript"))
          .map((e) => e.args?.data?.url || e.args?.data?.functionName).filter(Boolean)
      );
      return { startMs: ms(t.ts - t0), durationMs: ms(t.dur), scripts: [...scripts].slice(0, 3) };
    })
    .sort((a, b) => b.durationMs - a.durationMs);
  const longTaskSummary = {
    count: longTasks.length,
    totalBlockingTimeMs: longTasks.reduce((s, t) => s + t.durationMs - 50, 0),
    top: longTasks.slice(0, 5),
  };

  // Failed insights: names + estimated savings only
  const failedInsights = Object.entries(insights)
    .filter(([, m]) => m?.state === "fail")
    .map(([name, m]) => (m.metricSavings ? { name, savingsMs: m.metricSavings } : { name }));

  return { lcp, cls, longTasks: longTaskSummary, failedInsights };
}


// INP: one entry per scripted interaction, with its sub-parts and the long tasks around it.
// `labels` are the names of the clicked elements, in the order they were clicked.
// Each tap is named by the `cwv-tap:<selector>` marker that runInteractionTrace puts in the trace just before it.
export async function summarizeInteractions(traceEvents) {
  const model = Trace.TraceModel.Model.createWithAllHandlers();
  await model.parse(traceEvents);
  const parsed = model.parsedTrace();

  // A tap fires several events (pointerdown, pointerup, click) that share one interactionId.
  // The slowest of them is that interaction's latency.
  const byId = new Map();
  for (const e of parsed.data.UserInteractions.interactionEvents) {
    if (e.type.startsWith("key")) continue; // we only script taps; ignore the Escape presses between them
    const cur = byId.get(e.interactionId);
    if (!cur || e.dur > cur.dur) byId.set(e.interactionId, e);
  }
  const events = [...byId.values()].sort((a, b) => a.ts - b.ts);
  if (!events.length) return { labInpMs: null, interactions: [], note: "No interactions were recorded." };

  const pid = events[0].pid;
  const mainTid = traceEvents.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain" && e.pid === pid)?.tid;
  const main = traceEvents.filter((e) => e.ph === "X" && e.pid === pid && (mainTid == null || e.tid === mainTid));

  // Which code ran inside a task: script URLs (with function names) first, then the DOM events whose handlers did real work.
  const scriptsIn = (t) => {
    const inside = main.filter((e) => e.ts >= t.ts && e.ts < t.ts + t.dur);
    const code = inside.filter((e) => (e.name === "FunctionCall" || e.name === "EvaluateScript") && e.args?.data?.url)
      .map((e) => (e.args.data.functionName ? `${e.args.data.functionName} @ ${e.args.data.url}` : e.args.data.url));
    const events = inside.filter((e) => e.name === "EventDispatch" && e.dur > 5_000)
      .sort((a, b) => b.dur - a.dur).map((e) => `event:${e.args?.data?.type} (${ms(e.dur)} ms)`);
    return [...new Set([...code, ...events])].slice(0, 4);
  };

    const markers = traceEvents
    .filter((e) => e.name === "TimeStamp" && e.args?.data?.message?.startsWith("cwv-tap:"))
    .sort((a, b) => a.ts - b.ts);
  const targetOf = (e) => markers.filter((m) => m.ts <= e.ts).at(-1)?.args.data.message.slice(8) ?? "unknown";

  const interactions = events.map((e) => {
    const durMs = ms(e.dur);
    const inputDelay = e.inputDelay != null ? ms(e.inputDelay) : null;
    const processing = e.mainThreadHandling != null ? ms(e.mainThreadHandling) : null;
    const presentationDelay = e.presentationDelay != null ? ms(e.presentationDelay) : null;

    const overlap = main.filter((t) => t.name === "RunTask" && t.dur > 50_000 &&
      t.ts < e.ts + e.dur && t.ts + t.dur > e.ts)
      .sort((a, b) => b.dur - a.dur).slice(0, 3)
      .map((t) => ({ durationMs: ms(t.dur), scripts: scriptsIn(t) }));

    return { target: targetOf(e), latencyMs: durMs, subpartsMs: { inputDelay, processing, presentationDelay }, longTasks: overlap };
  });
  const worst = interactions.reduce((a, b) => (b.latencyMs > a.latencyMs ? b : a));
  return { labInpMs: worst.latencyMs, worstTarget: worst.target, interactions };
}