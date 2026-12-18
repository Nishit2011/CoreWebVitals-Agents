import puppeteer, { KnownDevices, PredefinedNetworkConditions } from "puppeteer";
import { summarizeTrace } from "./traceSummary.js";
import { withSpan } from "../telemetry.js";

// Cold-load trace in a real Chrome, summarised in code. Returns facts, never raw events.
function traceOnce(url, device, run) {
  return withSpan("lab.trace_run", { "cwv.url": url, "cwv.device": device, "cwv.lab.run": run }, async (span) => {
    const facts = await traceOnceInner(url, device);
    span.setAttributes({
      "cwv.lab.trace_events": facts.traceEventCount,
      "cwv.lab.lcp_ms": facts.lcp.valueMs ?? -1,
      "cwv.lab.cls": facts.cls.value ?? -1,
    });
    return facts;
  });
}

async function traceOnceInner(url, device) {
  const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage();
    if (device === "mobile") {
      await page.emulate(KnownDevices["Moto G4"]);
      await page.emulateCPUThrottling(4);
      await page.emulateNetworkConditions(PredefinedNetworkConditions["Slow 4G"]);
    } else {
      await page.setViewport({ width: 1350, height: 940 });
    }
    const cdp = await page.createCDPSession();
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true }); // cold load

    await page.tracing.start({ categories: TRACE_CATEGORIES });
    await page.goto(url, { waitUntil: "load", timeout: 90_000 });
    await new Promise((r) => setTimeout(r, 3000)); // let late shifts and LCP settle
    const buf = await page.tracing.stop();
    const { traceEvents } = JSON.parse(new TextDecoder().decode(buf));

    // backend node id -> "TAG#id.class1.class2"
    const describeNode = async (backendNodeId) => {
      if (backendNodeId == null) return null;
      try {
        await cdp.send("DOM.getDocument", { depth: -1 });
        const { node } = await cdp.send("DOM.describeNode", { backendNodeId });
        const attr = (k) => { const i = node.attributes?.indexOf(k); return i >= 0 ? node.attributes[i + 1] : ""; };
        const id = attr("id") ? `#${attr("id")}` : "";
        const cls = attr("class") ? "." + attr("class").trim().split(/\s+/).slice(0, 2).join(".") : "";
        return `${node.nodeName}${id}${cls}` || null;
      } catch { return null; }
    };

    const facts = await summarizeTrace(traceEvents, describeNode);
    return { url, device, throttling: device === "mobile" ? "4x CPU, Slow 4G" : "none", traceEventCount: traceEvents.length, ...facts };
  } finally {
    await browser.close();
  }
}

// Lab numbers are noisy, so run several cold loads and keep the median run for each metric (CLAUDE.md rule 8).
// LCP facts (and long tasks, insights) come from the median-LCP run; CLS facts from the median-CLS run.
// LAB_RUNS=1 in the environment gives a single quick run.
export async function runLabTrace(url, device, runs = Number(process.env.LAB_RUNS ?? 3)) {
  const results = [];
  for (let i = 0; i < runs; i++) results.push(await traceOnce(url, device, i + 1)); // one at a time: parallel runs would compete for CPU
  const median = (key) => [...results].sort((a, b) => (key(a) ?? Infinity) - (key(b) ?? Infinity))[Math.floor(results.length / 2)];
  const lcpRun = median((r) => r.lcp.valueMs);
  const clsRun = median((r) => r.cls.value);
  return {
    ...lcpRun,
    cls: clsRun.cls,
    runs,
    allRuns: { lcpMs: results.map((r) => r.lcp.valueMs), cls: results.map((r) => r.cls.value) },
  };
}

// The same trace categories the DevTools Performance panel records
const TRACE_CATEGORIES = [
  "-*", "blink.console", "blink.user_timing", "devtools.timeline", "disabled-by-default-devtools.screenshot",
  "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.invalidationTracking",
  "disabled-by-default-devtools.timeline.frame", "disabled-by-default-devtools.timeline.stack",
  "disabled-by-default-v8.cpu_profiler", "disabled-by-default-layout_shift.debug", "latencyInfo", "loading",
  "disabled-by-default-lighthouse", "v8.execute", "v8",
];