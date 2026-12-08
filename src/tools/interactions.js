import puppeteer, { KnownDevices, PredefinedNetworkConditions } from "puppeteer";
import { summarizeInteractions } from "./traceSummary.js";

async function openPage(url, device) {
  const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage();
  if (device === "mobile") {
    await page.emulate(KnownDevices["Moto G4"]);
    await page.emulateCPUThrottling(4);
    await page.emulateNetworkConditions(PredefinedNetworkConditions["Slow 4G"]);
  } else {
    await page.setViewport({ width: 1350, height: 940 });
  }
  await page.goto(url, { waitUntil: "load", timeout: 90_000 });
  await new Promise((r) => setTimeout(r, 3000)); // let scripts settle so taps hit a live page
  return { browser, page };
}

// Visible things a user can tap that don't navigate away. Returns at most 25, with a selector for each.
export async function listInteractions(url, device) {
  const { browser, page } = await openPage(url, device);
  try {
    return await page.evaluate(() => {
      const sel = 'button, [role="button"], [role="tab"], [role="menuitem"], summary, select, input[type="checkbox"], input[type="radio"], a[href^="#"], [aria-expanded], [onclick]';
      const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.value || el.title || "").trim().replace(/\s+/g, " ").slice(0, 40);
      const out = [];
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || el.disabled || getComputedStyle(el).visibility === "hidden") continue;
        if (r.right <= 0 || r.left >= innerWidth) continue; // off-canvas, e.g. inside a closed drawer
        const aboveFold = r.top < innerHeight && r.bottom > 0;
        if (aboveFold) { // covered by something else (or a hidden skip link): a user can't tap it
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit || !(el === hit || el.contains(hit))) continue;
        }
        const tag = el.tagName.toLowerCase();
        const text = label(el);
        out.push({ selector: el.id ? `#${CSS.escape(el.id)}` : `${tag}:text("${text}")`, tag, text, aboveFold });
      }
      // Above-the-fold first: that's what users tap most.
      return out.sort((a, b) => b.aboveFold - a.aboveFold).slice(0, 25);
    });
  } finally {
    await browser.close();
  }
}

// Load the page, then trace while tapping each selector (from listInteractions), at most 5.
export async function runInteractionTrace(url, device, selectors) {
  const { browser, page } = await openPage(url, device);
  try {
    await page.tracing.start({ categories: CATEGORIES });
    const clicked = [];
    for (const selector of selectors.slice(0, 5)) {
      const handle = await findTarget(page, selector);
      if (!handle) continue;
      const before = page.url();
      // Drop a named marker into the trace just before the tap, so the summary can tell which tap is which.
      await page.evaluate((s) => console.timeStamp(`cwv-tap:${s}`), selector);
      const ok = await handle.click().then(() => true, () => false);
      if (!ok) continue;
      clicked.push(selector);
      await new Promise((r) => setTimeout(r, 1500)); // let the response paint
      if (page.url() !== before) await page.goBack({ waitUntil: "load" }).catch(() => {});
      await page.keyboard.press("Escape").catch(() => {}); // close menus/dialogs before the next tap
      await new Promise((r) => setTimeout(r, 500));
    }
    const buf = await page.tracing.stop();
    const { traceEvents } = JSON.parse(new TextDecoder().decode(buf));
    const facts = await summarizeInteractions(traceEvents);
    return { url, device, throttling: device === "mobile" ? "4x CPU, Slow 4G" : "none", requested: selectors.length, clicked: clicked.length, ...facts };
  } finally {
    await browser.close();
  }
}

// Accepts "#id", any CSS selector, or `tag:text("Label")` from listInteractions.
async function findTarget(page, selector) {
  const m = selector.match(/^(\w+):text\("(.*)"\)$/);
  if (!m) return page.$(selector).catch(() => null);
  const [, tag, text] = m;
  const h = await page.evaluateHandle((tag, text) =>
    [...document.querySelectorAll(tag)].find((el) =>
      (el.getAttribute("aria-label") || el.innerText || el.value || el.title || "").trim().replace(/\s+/g, " ").slice(0, 40) === text), tag, text);
  return h.asElement();
}

const CATEGORIES = [
  "-*", "devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame",
  "disabled-by-default-devtools.timeline.stack", "latencyInfo", "loading", "v8.execute", "v8",
];