import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DiagnosisReport } from "../schema/diagnosis.js";
import { AgenticReport } from "../schema/agentic.js";
import { listSites, addSite, updateSite, removeSite } from "./sites.js";
import { enqueue, listJobs } from "./queue.js";

// Small JSON API for the report UI. Mounted inside the Vite dev server (see ui/vite.config.js).
//   GET    /api/sites                list sites
//   POST   /api/sites                add   { label, url, devices: ["mobile" | "desktop"] }
//   PUT    /api/sites/:id            edit
//   DELETE /api/sites/:id            remove
//   POST   /api/run                  queue  { siteId } (all its devices) or { siteId, device }, or { all: true }
//   GET    /api/queue                recent jobs and their status
//   GET    /api/reports              all saved reports (validated) and failed runs
//   POST   /api/agentic              queue an Agentic Fitment audit  { siteId }
//   GET    /api/agentic              all saved Agentic Fitment reports (validated) and failed audits
export async function handleApi(req, res) {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname.replace(/\/$/, "");
  const send = (status, data) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(data));
  };
  try {
    const body = ["POST", "PUT"].includes(req.method) ? await readJson(req) : null;
    const siteId = path.match(/^\/api\/sites\/([\w-]+)$/)?.[1];

    if (req.method === "GET" && path === "/api/sites") return send(200, await listSites());
    if (req.method === "POST" && path === "/api/sites") return send(201, await addSite(body));
    if (req.method === "PUT" && siteId) {
      const site = await updateSite(siteId, body);
      return site ? send(200, site) : send(404, { error: "No such site" });
    }
    if (req.method === "DELETE" && siteId) return (await removeSite(siteId)) ? send(204, null) : send(404, { error: "No such site" });

    if (req.method === "POST" && path === "/api/run") {
      const sites = await listSites();
      const targets = body?.all ? sites : sites.filter((s) => s.id === body?.siteId);
      if (!targets.length) return send(404, { error: "No such site" });
      const queued = targets.flatMap((s) => (body?.device ? [body.device] : s.devices).map((d) => enqueue(s, d)));
      return send(202, queued);
    }
    if (req.method === "GET" && path === "/api/queue") return send(200, listJobs());
    if (req.method === "GET" && path === "/api/reports") return send(200, await listReports());

    if (req.method === "POST" && path === "/api/agentic") {
      const site = (await listSites()).find((s) => s.id === body?.siteId);
      if (!site) return send(404, { error: "No such site" });
      return send(202, enqueue(site, "desktop", "agentic"));
    }
    if (req.method === "GET" && path === "/api/agentic") return send(200, await listAgentic());

    return send(404, { error: "Unknown API route" });
  } catch (e) {
    // Zod errors (bad site input) are the caller's fault; anything else is ours.
    return e.name === "ZodError" ? send(400, { error: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }) : send(500, { error: e.message });
  }
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

// Reports are read from disk on every request, so new runs show up without a restart.
// Each one is validated with the same Zod schema the agent uses; invalid files are flagged, never shown as reports.
async function listReports() {
  const read = async (dir) => {
    const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json"));
    return Promise.all(names.map(async (name) => ({ name, data: JSON.parse(await readFile(join(dir, name), "utf8")) })));
  };
  const ok = (await read("reports")).map(({ name, data }) => {
    const checked = DiagnosisReport.safeParse(data);
    return checked.success
      ? { name, ok: true, url: checked.data.url, device: checked.data.device, at: checked.data.generatedAt, report: checked.data }
      : { name, ok: false, url: data.url, device: data.device, at: null, errors: [`Rejected by schema: ${checked.error.issues[0]?.message}`] };
  });
  const failed = (await read("reports/failed")).map(({ name, data }) => ({
    name, ok: false, url: data.url, device: data.device, at: data.failedAt, errors: data.errors,
  }));
  return [...ok, ...failed].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
}

async function listAgentic() {
  const read = async (dir) => {
    const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json"));
    return Promise.all(names.map(async (name) => ({ name, data: JSON.parse(await readFile(join(dir, name), "utf8")) })));
  };
  const ok = (await read("reports/agentic")).map(({ name, data }) => {
    const checked = AgenticReport.safeParse(data);
    return checked.success
      ? { name, ok: true, url: checked.data.url, at: checked.data.generatedAt, report: checked.data }
      : { name, ok: false, url: data.url, at: data.generatedAt ?? null, errors: [`Rejected by schema: ${checked.error.issues[0]?.message}`] };
  });
  const failed = (await read("reports/agentic/failed")).map(({ name, data }) => ({ name, ok: false, url: data.url, at: data.failedAt, errors: data.errors }));
  return [...ok, ...failed].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
}
