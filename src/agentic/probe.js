import { withSpan, fail } from "../telemetry.js";
// HTTP helpers for the agentic audit: fetch as a given client, count redirects, time the first byte,
// and recognise bot-protection challenge pages.

export const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_BODY = 5 * 1024 * 1024; // read at most 5 MB of any response

// One span per probe. probe() never throws (a failed request comes back as status 0 + error), so the span
// is marked as an error here when that happens.
export function probe(url, opts = {}) {
  return withSpan("http.probe", { "http.request.method": "GET", "url.full": url, "cwv.probe.ua": opts.ua && opts.ua !== BROWSER_UA ? "bot" : "browser" }, async (span) => {
    const r = await probeInner(url, opts);
    span.setAttributes({ "http.response.status_code": r.status, "cwv.probe.redirects": r.redirects, "cwv.probe.bytes": r.bytes });
    if (r.status === 0) fail(span, new Error(r.error ?? "request failed"));
    return r;
  });
}

async function probeInner(url, { ua = BROWSER_UA, accept = "text/html,application/xhtml+xml,*/*;q=0.8", timeoutMs = 15000, maxRedirects = 6 } = {}) {
  const started = performance.now();
  let current = url;
  let redirects = 0;
  try {
    for (;;) {
      const res = await fetch(current, {
        redirect: "manual",
        headers: { "user-agent": ua, accept, "accept-language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ttfbMs = Math.round(performance.now() - started);
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location && redirects < maxRedirects) {
        redirects++;
        current = new URL(location, current).href;
        await res.body?.cancel();
        continue;
      }
      const { text, bytes } = await readCapped(res);
      return {
        ok: res.ok, status: res.status, finalUrl: current, redirects, ttfbMs, bytes, body: text,
        headers: Object.fromEntries(res.headers), contentType: res.headers.get("content-type") ?? "",
        totalMs: Math.round(performance.now() - started),
      };
    }
  } catch (e) {
    return { ok: false, status: 0, finalUrl: current, redirects, ttfbMs: null, bytes: 0, body: "", headers: {}, contentType: "", error: String(e.cause?.code ?? e.cause?.message ?? e.message ?? e) };
  }
}

async function readCapped(res) {
  if (!res.body) return { text: "", bytes: 0 };
  const reader = res.body.getReader();
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes <= MAX_BODY) chunks.push(value);
    else { await reader.cancel(); break; }
  }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), bytes };
}

// Which bot-protection product, if any, answered instead of the real page.
const CHALLENGES = [
  ["Cloudflare challenge", (r) => r.headers["cf-mitigated"] === "challenge" || /cf-chl|challenge-platform|cf_chl_opt|<title>Just a moment\.\.\.<\/title>/i.test(r.body)],
  ["AWS WAF challenge", (r) => "x-amzn-waf-action" in r.headers || /awswaf|aws-waf-token|gokuProps|\/challenge\.js/i.test(r.body)],
  ["Akamai block", (r) => r.status === 403 && /errors\.edgesuite\.net|Reference&#32;&#35;|Reference #\d/i.test(r.body)],
  ["Imperva challenge", (r) => /_Incapsula_Resource|incap_ses/i.test(r.body)],
  ["HUMAN (PerimeterX) challenge", (r) => /px-captcha|_pxAppId|perimeterx/i.test(r.body)],
  ["DataDome challenge", (r) => "x-datadome" in r.headers || /captcha-delivery\.com|datadome/i.test(r.body)],
  ["Vercel checkpoint", (r) => r.headers["x-vercel-mitigated"] === "challenge" || /Vercel Security Checkpoint/i.test(r.body)],
  ["CAPTCHA page", (r) => r.bytes < 20000 && /g-recaptcha|h-captcha|hcaptcha\.com|cf-turnstile/i.test(r.body)],
];

export function detectChallenge(r) {
  if (!r || r.status === 0) return null;
  for (const [name, test] of CHALLENGES) if (test(r)) return name;
  return null;
}

// What an agent experienced when it knocked: ok, blocked, challenge, paywall or error.
export function outcomeOf(r) {
  if (r.status === 0) return { outcome: "error", detail: String(r.error ?? "no response") };
  if (r.status === 402) return { outcome: "paywall", detail: r.headers["crawler-price"] ? `Pay per crawl: ${r.headers["crawler-price"]} per page` : "402 Payment Required" };
  const challenge = detectChallenge(r);
  if (challenge) return { outcome: "challenge", detail: challenge };
  if ([401, 403, 406, 429, 451, 503].includes(r.status)) return { outcome: "blocked", detail: `HTTP ${r.status}` };
  if (r.status >= 400) return { outcome: "error", detail: `HTTP ${r.status}` };
  return { outcome: "ok", detail: `HTTP ${r.status}` };
}
