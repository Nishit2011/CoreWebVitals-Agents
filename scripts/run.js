import { diagnose } from "../src/agent/diagnose.js";
import { diagnoseMulti } from "../src/agent/orchestrator.js";
import { saveRun } from "../src/reports.js";
import { shutdownTelemetry } from "../src/telemetry.js";
 
const args = process.argv.slice(2);
const multi = args.includes("--multi");
const [url = "https://web.dev/", device = "mobile"] = args.filter((a) => !a.startsWith("--"));
const mode = multi ? "multi" : "single";
 
const started = Date.now();
const result = multi ? await diagnoseMulti({ url, device }) : { ok: true, report: await diagnose({ url, device }) };
console.error(`[time] ${mode}: ${((Date.now() - started) / 1000).toFixed(0)}s`);
 
const file = await saveRun(result, { url, device, mode });
console.error(`[saved] ${file}`);
if (result.traceId) console.error(`[trace] ${result.traceId}`);
await shutdownTelemetry(); // flush spans before exit
if (!result.ok) {
  console.error(`[failed run]\n${result.errors.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(result.report, null, 2));
}
 