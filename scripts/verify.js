import { readFile, writeFile } from "node:fs/promises";
import { measureLab, verdict } from "../src/verify/measure.js";

// Usage: node scripts/verify.js reports/approvals/<report>.json
// Re-measures every approved metric in the lab (code only, no LLM) and compares it with the "before" snapshot.
const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/verify.js reports/approvals/<report>.json");
const approval = JSON.parse(await readFile(path, "utf8"));

let allConfirmed = true;
for (const d of approval.decisions.filter((x) => x.approved)) {
  const after = await measureLab(approval.url, approval.device, d.metric);
  d.verification = { verifiedAt: new Date().toISOString(), ...verdict(d.before, after) };
  const v = d.verification;
  console.log(`${v.result.toUpperCase().padEnd(24)} ${d.metric}: ${v.before} -> ${v.after} (${v.ratingAfter})`);
  if (v.goneInsights.length) console.log(`  insights now passing: ${v.goneInsights.join(", ")}`);
  if (v.newInsights.length) console.log(`  new failing insights: ${v.newInsights.join(", ")}`);
  if (v.result !== "confirmed") allConfirmed = false;
}

await writeFile(path, JSON.stringify(approval, null, 2) + "\n");
console.log(`\nSaved verdicts to ${path}. Lab result only: field (CrUX) data takes about 28 days to catch up.`);
process.exitCode = allConfirmed ? 0 : 1;
