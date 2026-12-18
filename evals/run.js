import { mkdir, writeFile } from "node:fs/promises";
import { diagnoseMulti } from "../src/agent/orchestrator.js";
import { startEvalServer } from "./server.js";
import { CASES, score } from "./cases.js";
import { shutdownTelemetry } from "../src/telemetry.js";

// Usage: npm run evals            (all cases)
//        npm run evals -- lcp     (only cases whose name contains "lcp")
const filter = process.argv[2] ?? "";
const cases = CASES.filter((c) => c.name.includes(filter));
const server = await startEvalServer(4173);
const results = [];

for (const c of cases) {
  const started = Date.now();
  let row;
  try {
    const result = await diagnoseMulti({ url: `http://localhost:4173/${c.name}`, device: "mobile" });
    const costUsd = (result.usage ?? []).reduce((s, u) => s + u.costUsd, 0);
    row = result.ok
      ? { ...score(c, result.report), costUsd, traceId: result.traceId }
      : { pass: false, error: `failed run: ${result.errors.join("; ")}`, costUsd, traceId: result.traceId };
  } catch (e) {
    row = { pass: false, error: e.message, costUsd: 0 };
  }
  row = { case: c.name, metric: c.metric, planted: c.planted, seconds: Math.round((Date.now() - started) / 1000), ...row };
  results.push(row);
  const detail = row.error ?? Object.entries(row.checks).filter(([, ok]) => !ok).map(([k]) => k).join(", ");
  console.error(`${row.pass ? "PASS" : "FAIL"}  ${c.name.padEnd(22)} ${c.metric} ${String(row.value ?? "-").padStart(6)} ${row.rating ?? ""} ${detail ? `<- ${detail}` : ""}`);
}
server.close();
await shutdownTelemetry(); // flush spans

const passed = results.filter((r) => r.pass).length;
const cost = results.reduce((s, r) => s + r.costUsd, 0);
console.error(`\n${passed}/${results.length} passed · cost $${cost.toFixed(3)}`);

await mkdir("evals/results", { recursive: true });
const file = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
await writeFile(file, JSON.stringify({ passed, total: results.length, costUsd: cost, results }, null, 2) + "\n");
console.error(`[saved] ${file}`);

process.exitCode = passed === results.length ? 0 : 1; // any miss blocks the prompt change
