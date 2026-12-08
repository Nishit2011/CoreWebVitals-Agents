import "dotenv/config";
import { DiagnosisInput, DiagnosisReport } from "../schema/diagnosis.js";
import { getFieldData } from "../tools/crux.js";
import { runLabTrace } from "../tools/labTrace.js";
import { labServer } from "./labTool.js";
import { runSpecialist } from "./specialists.js";

// Controller: code gathers evidence once, specialists reason in parallel, code merges and validates.
export async function diagnoseMulti(input) {
  const { url, device } = DiagnosisInput.parse(input);
  const started = Date.now();

  // 1. Evidence, gathered once by code (no LLM).
  const [crux, lab] = await Promise.all([getFieldData(url, device), runLabTrace(url, device)]);
  const field = crux ?? { LCP: null, INP: null, CLS: null };
  const evidenceSeconds = (Date.now() - started) / 1000;

  // 2. Each specialist gets only its own slice.
  const results = await Promise.all([
    runSpecialist("LCP", {
      url, device, field: { LCP: field.LCP },
      lab: { throttling: lab.throttling, lcp: lab.lcp, failedInsights: lab.failedInsights },
    }),
    runSpecialist("CLS", {
      url, device, field: { CLS: field.CLS },
      lab: { throttling: lab.throttling, cls: lab.cls, failedInsights: lab.failedInsights },
    }),
    runSpecialist("INP", {
      url, device, field: { INP: field.INP },
      lab: { throttling: lab.throttling, longTasks: lab.longTasks },
    }, {
      mcpServers: { lab: labServer },
      allowedTools: ["mcp__lab__list_interactions", "mcp__lab__run_interaction_trace"],
      disallowedTools: ["mcp__lab__run_lab_trace"], // the load trace already ran
    }),
  ]);

  // 3. Merge in code. generatedAt is stamped here, not invented by a model.
  const report = DiagnosisReport.parse({
    url,
    device,
    generatedAt: new Date().toISOString(),
    metrics: results.map((r) => r.diagnosis),
  });

  const usage = results.map((r) => r.usage);
  const total = usage.reduce((t, u) => ({
    turns: t.turns + u.turns, inputTokens: t.inputTokens + u.inputTokens,
    outputTokens: t.outputTokens + u.outputTokens, costUsd: t.costUsd + u.costUsd,
  }), { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  for (const u of usage) console.error(`[usage] ${u.metric}: turns=${u.turns} in=${u.inputTokens} out=${u.outputTokens} cost=$${u.costUsd.toFixed(4)} ${u.seconds.toFixed(0)}s`);
  console.error(`[usage] TOTAL: turns=${total.turns} in=${total.inputTokens} out=${total.outputTokens} cost=$${total.costUsd.toFixed(4)} evidence=${evidenceSeconds.toFixed(0)}s wall=${((Date.now() - started) / 1000).toFixed(0)}s`);

  return report;
}