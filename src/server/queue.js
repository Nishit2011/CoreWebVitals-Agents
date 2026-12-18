import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { saveRun } from "../reports.js";

// Runs assessments one at a time: each run drives Chrome, and parallel runs would distort the lab numbers.
const jobs = [];
let running = false;

export function enqueue(site, device) {
  // The same site + device already waiting or running? Don't queue it twice.
  const existing = jobs.find((j) => j.siteId === site.id && j.device === device && (j.status === "queued" || j.status === "running"));
  if (existing) return existing;
  const job = {
    id: randomUUID().slice(0, 8), siteId: site.id, label: site.label, url: site.url, device,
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
