import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// The sites you assess, kept in sites.json at the repo root.
const FILE = "sites.json";

export const SiteInput = z.object({
  label: z.string().trim().min(1).max(60),
  url: z.string().url().refine((u) => /^https?:\/\//.test(u), "Must start with http:// or https://"),
  devices: z.array(z.enum(["mobile", "desktop"])).min(1),
});

export async function listSites() {
  try {
    return JSON.parse(await readFile(FILE, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return []; // no sites yet
    throw e;
  }
}

const save = (sites) => writeFile(FILE, JSON.stringify(sites, null, 2) + "\n");

export async function addSite(input) {
  const site = { id: randomUUID().slice(0, 8), ...SiteInput.parse(input) };
  const sites = await listSites();
  sites.push(site);
  await save(sites);
  return site;
}

export async function updateSite(id, input) {
  const sites = await listSites();
  const i = sites.findIndex((s) => s.id === id);
  if (i < 0) return null;
  sites[i] = { id, ...SiteInput.parse(input) };
  await save(sites);
  return sites[i];
}

export async function removeSite(id) {
  const sites = await listSites();
  const kept = sites.filter((s) => s.id !== id);
  await save(kept);
  return kept.length < sites.length;
}
