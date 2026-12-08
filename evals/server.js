import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const PAGES = new URL("./pages/", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".js": "text/javascript" };

// Serves the planted-bug pages:
//   /<case>                    -> pages/<case>.html
//   /slow/<file>?delay=<ms>    -> pages/assets/<file>, sent after <ms> milliseconds
export function startEvalServer(port = 4173) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    let file;
    if (url.pathname.startsWith("/slow/")) {
      await new Promise((r) => setTimeout(r, Number(url.searchParams.get("delay") ?? 0)));
      file = join(PAGES, "assets", url.pathname.slice("/slow/".length));
    } else {
      file = join(PAGES, `${url.pathname.replace(/^\/|\/$/g, "")}.html`);
    }
    if (!file.startsWith(PAGES)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

// `node evals/server.js` serves the pages so you can open them in a browser.
if (import.meta.url === `file://${process.argv[1]}`) {
  await startEvalServer();
  console.log("Eval pages on http://localhost:4173/<case>, e.g. http://localhost:4173/lcp-lazy-hero");
}
