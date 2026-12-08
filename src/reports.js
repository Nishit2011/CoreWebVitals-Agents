import { mkdir, writeFile } from "node:fs/promises";
 
// Save every run: valid reports to reports/, failed runs (with the reason and cost) to reports/failed/.
export async function saveRun(result, { url, device, mode }) {
  const dir = result.ok ? "reports" : "reports/failed";
  await mkdir(dir, { recursive: true });
  const host = new URL(url).hostname.replace(/^www\./, "");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = `${dir}/${host}-${device}-${mode}-${stamp}.json`;
  const body = result.ok
    ? result.report
    : { url, device, mode, failedAt: new Date().toISOString(), errors: result.errors, usage: result.usage };
  await writeFile(file, JSON.stringify(body, null, 2) + "\n");
  return file;
}
 