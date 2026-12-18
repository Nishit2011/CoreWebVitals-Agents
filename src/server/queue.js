import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { saveRun } from "../reports.js";

// Runs assessments one at a time: each run drives Chrome, and parallel runs would distort the lab numbers.
const jobs = [];
let running = false;

// kind "cwv" = Core Web Vitals diagnosis (per device); kind "agentic" = Agentic Fitment audit (one per site).
export function enqueue(site, device, kind = "cwv") {
  // The same site + device + kind already waiting or running? Don't queue it twice.
  const existing = jobs.find((j) => j.siteId === site.id && j.device === device && j.kind === kind && (j.status === "queued" || j.status === "running"));
  if (existing) return existing;
  const job = {
    id: randomUUID().slice(0, 8), siteId: site.id, label: site.label, url: site.url, device, kind,
    status: "queued", queuedAt: new Date().toISOString(),
  };
  jobs.push(job);
  pump();
  return job;
}

export const listJobs = () => jobs.slice(-50);

async function pump() {
  if (running) return;
  const job = jobs.find((j) => j.status === "queued");
  if (!job) return;
  running = true;
  job.status = "running";
  job.startedAt = new Date().toISOString();
  try {
    if (job.kind === "agentic") {
      await runAgentic(job);
      return;
    }
    // Loaded at run time (not bundled into the Vite config), so it is the same code run.js uses.
    const { diagnoseMulti } = await import(pathToFileURL(resolve("src/agent/orchestrator.js")).href);
    const result = await diagnoseMulti({ url: job.url, device: job.device });
    job.report = await saveRun(result, { url: job.url, device: job.device, mode: "multi" });
    job.traceId = result.traceId ?? undefined;
    job.costUsd = (result.usage ?? []).reduce((s, u) => s + u.costUsd, 0);
    job.status = result.ok ? "done" : "failed";
    if (!result.ok) job.errors = result.errors;
  } catch (e) {
    job.status = "failed"; // e.g. the page never loaded, or Chrome crashed
    job.errors = [e.message];
  } finally {
    job.finishedAt = new Date().toISOString();
    running = false;
    pump(); // next job
  }
}

// Agentic Fitment: no LLM, so no cost. Saved to reports/agentic/, failures to reports/agentic/failed/.
async function runAgentic(job) {
  const { runAgenticAudit } = await import(pathToFileURL(resolve("src/agentic/audit.js")).href);
  const host = new URL(job.url).hostname.replace(/^www\./, "");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  try {
    const report = await runAgenticAudit(job.url, { onStage: (s) => { job.stage = s; } });
    await mkdir("reports/agentic", { recursive: true });
    job.report = `reports/agentic/${host}-${stamp}.json`;
    await writeFile(job.report, JSON.stringify(report, null, 2) + "\n");
    job.status = "done";
    job.costUsd = 0;
  } catch (e) {
    await mkdir("reports/agentic/failed", { recursive: true });
    job.errors = [e.message];
    job.report = `reports/agentic/failed/${host}-${stamp}.json`;
    await writeFile(job.report, JSON.stringify({ kind: "agentic", url: job.url, failedAt: new Date().toISOString(), errors: job.errors }, null, 2) + "\n");
    job.status = "failed";
  }
}
