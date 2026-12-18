import { runAgenticAudit } from "../src/agentic/audit.js";
import { AgenticReport } from "../src/schema/agentic.js";
import { shutdownTelemetry } from "../src/telemetry.js";

// Run the Agentic Fitment audit from the command line:  node scripts/agentic.js https://www.example.com/
const url = process.argv[2];
if (!url) { console.error("Usage: node scripts/agentic.js <url>"); process.exit(1); }
const started = Date.now();
const report = AgenticReport.parse(await runAgenticAudit(url, { onStage: (s) => console.error(`[stage] ${s}`) }));
console.error(`[agentic] ${report.score}/100 (${report.grade}) in ${((Date.now() - started) / 1000).toFixed(0)}s`);
for (const c of report.categories) console.error(`  ${c.name.padEnd(16)} ${c.score ?? "-"}`);
console.log(JSON.stringify(report, null, 2));
await shutdownTelemetry(); // flush spans
