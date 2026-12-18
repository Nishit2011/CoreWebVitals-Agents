import "dotenv/config";
import { z } from "zod";
import { DiagnosisInput, DiagnosisReport, measured } from "../schema/diagnosis.js";
import { getFieldData } from "../tools/crux.js";
import { runLabTrace } from "../tools/labTrace.js";
import { createLabServer } from "./labTool.js";
import { runSpecialist } from "./specialists.js";
import { withSpan, traceIdOf, fail } from "../telemetry.js";

// Controller: code gathers evidence once, specialists reason in parallel, code merges and validates.
// Returns { ok: true, report, usage, traceId } or, for a failed run, { ok: false, errors, usage, traceId }.
// traceId is null unless OpenTelemetry is on (see src/telemetry.js).
export async function diagnoseMulti(input) {
  const { url, device } = DiagnosisInput.parse(input);
  return withSpan("diagnosis multi", {
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": "orchestrator",
    "cwv.url": url,
    "cwv.device": device,
    "cwv.mode": "multi",
  }, async (span) => {
    const result = await runDiagnosis(url, device);
    const costUsd = (result.usage ?? []).reduce((s, u) => s + u.costUsd, 0);
    span.setAttributes({
      "cwv.run.ok": result.ok,
      "cwv.agent.cost_usd": costUsd,
      "gen_ai.usage.input_tokens": (result.usage ?? []).reduce((s, u) => s + u.inputTokens, 0),
      "gen_ai.usage.output_tokens": (result.usage ?? []).reduce((s, u) => s + u.outputTokens, 0),
    });
    if (result.ok) {
      for (const m of result.report.metrics) span.setAttribute(`cwv.result.${m.metric}`, `${m.rating} ${m.value ?? "n/a"} (${m.source})`);
    } else {
      // A run that fails validation or a specialist is a failed run: make it show red in the trace UI.
      fail(span, new Error(result.errors.join("; ")));
    }
    return { ...result, traceId: traceIdOf(span) };
  });
}

async function runDiagnosis(url, device) {
  const started = Date.now();

  // 1. Evidence, gathered once by code (no LLM).
  const [crux, lab] = await Promise.all([
    withSpan("evidence crux", { "cwv.evidence": "field" }, async (s) => {
      const r = await getFieldData(url, device);
      s.setAttribute("cwv.crux.has_data", r != null);
      return r;
    }),
    withSpan("evidence lab_trace", { "cwv.evidence": "lab" }, async (s) => {
      const r = await runLabTrace(url, device);
      s.setAttributes({ "cwv.lab.runs": r.runs, "cwv.lab.trace_events": r.traceEventCount, "cwv.lab.throttling": r.throttling });
      return r;
    }),
  ]);
  const field = crux ?? { LCP: null, INP: null, CLS: null };
  const evidenceSeconds = (Date.now() - started) / 1000;

  // 2. The numbers, decided by code. INP's lab value only exists after the INP specialist's taps,
  //    so we capture it straight from the tool result.
  const lcp = measured("LCP", field.LCP, lab.lcp.valueMs);
  const cls = measured("CLS", field.CLS, lab.cls.value);
  let labInp = null;
  // A function, so the server (and its tool-call spans) is created inside the INP specialist's span.
  const inpServer = () => createLabServer({
    onInteractions: (r) => { if (r.labInpMs != null) labInp = Math.max(labInp ?? 0, r.labInpMs); },
  });

  // 3. Each specialist gets only its own slice, plus the measured numbers it must not contradict.
  //    allSettled: one bad specialist fails the run, but we still collect the others' cost and the reason.
  const settled = await Promise.allSettled([
    runSpecialist("LCP", {
      url, device, measured: lcp, field: { LCP: field.LCP },
      lab: { throttling: lab.throttling, lcp: lab.lcp, failedInsights: lab.failedInsights },
    }),
    runSpecialist("CLS", {
      url, device, measured: cls, field: { CLS: field.CLS },
      lab: { throttling: lab.throttling, cls: lab.cls, failedInsights: lab.failedInsights },
    }),
    runSpecialist("INP", {
      url, device, measured: measured("INP", field.INP, null), field: { INP: field.INP },
      lab: { throttling: lab.throttling, longTasks: lab.longTasks },
    }, {
      mcpServers: () => ({ lab: inpServer() }),
      allowedTools: ["mcp__lab__list_interactions", "mcp__lab__run_interaction_trace"],
      disallowedTools: ["mcp__lab__run_lab_trace"], // the load trace already ran
    }),
  ]);
  const usage = settled.map((s) => (s.status === "fulfilled" ? s.value.usage : s.reason.usage)).filter(Boolean);
  logUsage(usage, evidenceSeconds, started);
  const errors = settled.filter((s) => s.status === "rejected").map((s) => s.reason.message);
  if (errors.length) return { ok: false, errors, usage };

  const [lcpR, clsR, inpR] = settled.map((s) => s.value);
  const inp = measured("INP", field.INP, labInp);

  // 4. Merge in code: numbers from code, reasoning from the specialists. generatedAt is stamped here.
  const checked = DiagnosisReport.safeParse({
    url,
    device,
    generatedAt: new Date().toISOString(),
    metrics: [
      { ...lcp, ...lcpR.answer },
      { ...inp, ...inpR.answer },
      { ...cls, ...clsR.answer },
    ],
  });
  if (!checked.success) return { ok: false, errors: [z.prettifyError(checked.error)], usage };
  return { ok: true, report: checked.data, usage };
}

function logUsage(usage, evidenceSeconds, started) {
  const total = usage.reduce((t, u) => ({
    turns: t.turns + u.turns, inputTokens: t.inputTokens + u.inputTokens,
    outputTokens: t.outputTokens + u.outputTokens, costUsd: t.costUsd + u.costUsd,
  }), { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  for (const u of usage) console.error(`[usage] ${u.metric}: turns=${u.turns} in=${u.inputTokens} out=${u.outputTokens} cost=$${u.costUsd.toFixed(4)} ${u.seconds.toFixed(0)}s${u.retried ? " (retried)" : ""}`);
  console.error(`[usage] TOTAL: turns=${total.turns} in=${total.inputTokens} out=${total.outputTokens} cost=$${total.costUsd.toFixed(4)} evidence=${evidenceSeconds.toFixed(0)}s wall=${((Date.now() - started) / 1000).toFixed(0)}s`);
}
