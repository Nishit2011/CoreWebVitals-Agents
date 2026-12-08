import * as Trace from "@paulirish/trace_engine";
import { polyfillDOMRect } from "@paulirish/trace_engine/analyze-trace.mjs";

polyfillDOMRect(); // trace_engine expects the browser's DOMRect

const ms = (us) => Math.round(us / 1000); // trace timestamps are in microseconds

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