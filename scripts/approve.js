import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";
import { DiagnosisReport } from "../src/schema/diagnosis.js";
import { measureLab } from "../src/verify/measure.js";

// Usage: node scripts/approve.js reports/<report>.json
// Shows each failing metric's proposed fix and asks a person to approve it.
// For every approved fix it records a lab "before" snapshot, so verify.js can compare like with like.
const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/approve.js reports/<report>.json");
const report = DiagnosisReport.parse(JSON.parse(await readFile(path, "utf8")));
const failing = report.metrics.filter((m) => m.rating === "needs-improvement" || m.rating === "poor");
if (!failing.length) {
  console.log("Nothing to approve: every metric is good or unknown.");
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const decisions = [];
for (const m of failing) {
  console.log(`\n── ${m.metric}: ${m.value} (${m.source}, ${m.rating}, confidence ${m.confidence})`);
  console.log(`Root cause: ${m.rootCause}`);
  console.log(`Proposed fix: ${m.fix}`);
  const answer = (await rl.question("Approve this fix? (y / n / or type a note to approve with it) ")).trim();
  const approved = answer.toLowerCase() === "y" || (answer !== "" && answer.toLowerCase() !== "n");
  decisions.push({ metric: m.metric, approved, note: approved && answer.toLowerCase() !== "y" ? answer : null, fix: m.fix });
}
rl.close();

const approved = decisions.filter((d) => d.approved);
for (const d of approved) {
  console.log(`Measuring ${d.metric} "before" in the lab...`);
  d.before = await measureLab(report.url, report.device, d.metric);
  console.log(`  ${d.metric} before: ${d.before.value} (${d.before.rating})`);
}

await mkdir("reports/approvals", { recursive: true });
const out = `reports/approvals/${basename(path)}`;
await writeFile(out, JSON.stringify({
  report: path, url: report.url, device: report.device,
  approvedAt: new Date().toISOString(), decisions,
}, null, 2) + "\n");
console.log(`\n${approved.length}/${decisions.length} fixes approved. Saved ${out}`);
console.log(approved.length ? `Apply the fix, then run: node scripts/verify.js ${out}` : "Nothing to verify.");
