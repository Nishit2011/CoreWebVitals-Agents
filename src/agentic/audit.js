import { withSpan } from "../telemetry.js";
import puppeteer from "puppeteer";
import { probe, outcomeOf, BROWSER_UA } from "./probe.js";
import { parseRobots, isAllowed } from "./robots.js";

// Agentic Fitment: how easily AI agents can reach, read and use a page, and what it costs them.
// Everything here is measured and scored in code (no LLM), so the same page always gets the same score.

// AI crawlers and agents. "user" = fetches a page because a person asked an assistant right now;
// "search" = builds an AI search index; "training" = collects data to train models.
export const BOTS = [
  { token: "ChatGPT-User", owner: "OpenAI", purpose: "user", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot" },
  { token: "OAI-SearchBot", owner: "OpenAI", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot" },
  { token: "GPTBot", owner: "OpenAI", purpose: "training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot" },
  { token: "Claude-User", owner: "Anthropic", purpose: "user", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Claude-User/1.0; +Claude-User@anthropic.com" },
  { token: "Claude-SearchBot", owner: "Anthropic", purpose: "search", ua: null },
  { token: "ClaudeBot", owner: "Anthropic", purpose: "training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +claudebot@anthropic.com" },
  { token: "Perplexity-User", owner: "Perplexity", purpose: "user", ua: null },
  { token: "PerplexityBot", owner: "Perplexity", purpose: "search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot" },
  { token: "Google-Extended", owner: "Google", purpose: "training", ua: null },
  { token: "Applebot-Extended", owner: "Apple", purpose: "training", ua: null },
  { token: "CCBot", owner: "Common Crawl", purpose: "training", ua: null },
  { token: "meta-externalagent", owner: "Meta", purpose: "training", ua: null },
];

export const CATEGORIES = [
  { id: "access", name: "Access", question: "Can agents get in?", weight: 30 },
  { id: "discoverability", name: "Discoverability", question: "Can agents find the right pages?", weight: 20 },
  { id: "readability", name: "Readability", question: "Can agents read the content easily?", weight: 20 },
  { id: "usability", name: "Usability", question: "Can browser agents see and use the controls?", weight: 15 },
  { id: "tax", name: "Agentic tax", question: "How much does it cost an agent to fetch?", weight: 15 },
];

const VALUE = { pass: 1, warn: 0.5, fail: 0 };
const tokens = (chars) => Math.round(chars / 4); // rough: about 4 characters per token
const kb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
const pct = (x) => `${Math.round(x * 100)}%`;
const list = (xs) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// Code only, no LLM: traced as one span with an event per stage; each HTTP probe is a child span (see probe.js).
export function runAgenticAudit(inputUrl, { onStage = () => {} } = {}) {
  return withSpan("agentic_audit", { "cwv.url": inputUrl, "cwv.mode": "agentic" }, async (span) => {
    const report = await auditInner(inputUrl, (s) => { span.addEvent("stage", { "cwv.stage": s }); onStage(s); });
    span.setAttributes({ "cwv.agentic.score": report.score ?? -1, "cwv.agentic.grade": report.grade });
    return report;
  });
}

async function auditInner(inputUrl, onStage) {
  const started = new Date();

  // 1. The page itself, as a normal browser would request it.
  onStage("fetch");
  const page = await probe(inputUrl);
  if (page.status === 0) throw new Error(`Couldn't reach ${inputUrl} (${page.error}). Check the address, or whether the site is up.`);
  const finalUrl = page.finalUrl;
  const origin = new URL(finalUrl).origin;
  const path = new URL(finalUrl).pathname + new URL(finalUrl).search;
  const browserOutcome = outcomeOf(page);

  // 2. robots.txt and the agent-facing files.
  onStage("files");
  const [robotsRes, llms, sitemapGuess, apiCatalog, mcpCard, skills, markdown] = await Promise.all([
    probe(`${origin}/robots.txt`, { accept: "text/plain,*/*" }),
    probe(`${origin}/llms.txt`, { accept: "text/plain,text/markdown,*/*" }),
    probe(`${origin}/sitemap.xml`, { accept: "application/xml,text/xml,*/*" }),
    probe(`${origin}/.well-known/api-catalog`, { accept: "application/linkset+json,application/json,*/*" }),
    probe(`${origin}/.well-known/mcp/server-card.json`, { accept: "application/json,*/*" }),
    probe(`${origin}/.well-known/agent-skills/index.json`, { accept: "application/json,*/*" }),
    probe(finalUrl, { accept: "text/markdown, text/html;q=0.5" }),
  ]);
  const notHtml = (r) => r.ok && !/text\/html/i.test(r.contentType) && !/^\s*</.test(r.body.slice(0, 200));
  const robotsFound = robotsRes.ok && !/text\/html/i.test(robotsRes.contentType);
  const robots = parseRobots(robotsFound ? robotsRes.body : "");
  const sitemapFound = robots.sitemaps.length > 0 || (sitemapGuess.ok && /<(urlset|sitemapindex)/i.test(sitemapGuess.body));
  const llmsFound = notHtml(llms) && llms.body.trim().length > 0;
  const linkHeader = page.headers?.link ?? "";
  const agentFiles = [
    apiCatalog.ok && notHtml(apiCatalog) && "API catalog (/.well-known/api-catalog)",
    mcpCard.ok && notHtml(mcpCard) && "MCP server card",
    skills.ok && notHtml(skills) && "Agent skills index",
    /rel="?(api-catalog|service-desc|describedby)/i.test(linkHeader) && "Link header for agents",
  ].filter(Boolean);
  const markdownOk = markdown.ok && /text\/markdown/i.test(markdown.contentType);

  // 3. Knock as each AI agent that has a known user-agent string.
  onStage("agents");
  const bots = await Promise.all(
    BOTS.map(async (b) => {
      const rule = robotsFound ? isAllowed(robots, b.token, path) : { verdict: "allowed", named: false, rule: null };
      let live = null;
      if (b.ua) {
        const r = await probe(finalUrl, { ua: b.ua });
        live = { status: r.status, ...outcomeOf(r) };
      }
      return { token: b.token, owner: b.owner, purpose: b.purpose, robots: rule.verdict, robotsRule: rule.rule, live };
    })
  );

  // 4. What a non-JavaScript agent can read straight from the HTML.
  const html = page.body ?? "";
  const meta = readHtml(html);

  // 5. What a browser agent sees: render in Chrome, count the downloads, read the accessibility facts.
  onStage("render");
  const rendered = await renderPage(finalUrl).catch((e) => ({ error: e.message }));

  // 6. Score.
  onStage("score");
  const checks = buildChecks({ page, browserOutcome, robotsFound, robots, bots, sitemapFound, llmsFound, agentFiles, markdownOk, meta, rendered });
  const scored = scoreAll(checks);

  return {
    kind: "agentic",
    url: inputUrl,
    finalUrl,
    generatedAt: started.toISOString(),
    score: scored.score,
    grade: grade(scored.score),
    categories: scored.categories,
    bots,
    tax: {
      htmlBytes: page.bytes,
      htmlTokens: tokens(html.length),
      textTokens: tokens(meta.text.length),
      renderedTextTokens: rendered.textChars != null ? tokens(rendered.textChars) : null,
      ttfbMs: page.ttfbMs,
      redirects: page.redirects,
      requests: rendered.requests ?? null,
      transferBytes: rendered.transferBytes ?? null,
      noJsShare: rendered.textChars ? Math.min(1, meta.text.length / rendered.textChars) : null,
      markdownAvailable: markdownOk,
    },
  };
}

export const grade = (s) => (s == null ? "Not scored" : s >= 80 ? "Agent-ready" : s >= 60 ? "Partly ready" : s >= 40 ? "Hard for agents" : "Mostly closed to agents");

// ---------- reading the raw HTML ----------

function readHtml(html) {
  const attr = (re) => html.match(re)?.[1]?.trim() ?? null;
  const metaContent = (name) =>
    attr(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i")) ??
    attr(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, "i"));
  const jsonLdTypes = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (x) => {
        if (Array.isArray(x)) return x.forEach(walk);
        if (x && typeof x === "object") {
          if (x["@type"]) [].concat(x["@type"]).forEach((t) => jsonLdTypes.push(String(t)));
          if (x["@graph"]) walk(x["@graph"]);
        }
      };
      walk(JSON.parse(m[1]));
    } catch { jsonLdTypes.push("(invalid JSON-LD)"); }
  }
  const text = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&[a-z#0-9]+;/gi, "x")
    .replace(/\s+/g, " ")
    .trim();
  return {
    title: attr(/<title[^>]*>([^<]*)<\/title>/i),
    description: metaContent("description"),
    canonical: attr(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) ?? attr(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i),
    ogTitle: metaContent("og:title"),
    ogDescription: metaContent("og:description"),
    lang: attr(/<html[^>]*\slang=["']([^"']+)["']/i),
    jsonLdTypes: [...new Set(jsonLdTypes)],
    microdata: (html.match(/itemtype=["']https?:\/\/schema\.org\/[^"']+["']/gi) ?? []).length,
    h1: (html.match(/<h1[\s>]/gi) ?? []).length,
    text,
  };
}

// ---------- rendering in Chrome ----------

async function renderPage(url) {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: process.getuid?.() === 0 ? ["--no-sandbox"] : [], // Chrome refuses to run as root without it (containers)
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1350, height: 940 });
    await page.setUserAgent(BROWSER_UA);
    const cdp = await page.createCDPSession();
    await cdp.send("Network.enable");
    let requests = 0;
    let transferBytes = 0;
    cdp.on("Network.requestWillBeSent", () => requests++);
    cdp.on("Network.loadingFinished", (e) => { transferBytes += e.encodedDataLength ?? 0; });

    await page.goto(url, { waitUntil: "networkidle2", timeout: 45000 }).catch(() => {}); // a page that never goes quiet is still measured
    await new Promise((r) => setTimeout(r, 1500));

    const facts = await page.evaluate(() => {
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
      };
      const nameOf = (el) => {
        const by = el.getAttribute("aria-labelledby");
        const labelled = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "";
        const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent ?? "" : "";
        const wrap = el.closest("label")?.textContent ?? "";
        const img = [...el.querySelectorAll("img[alt], svg title")].map((i) => i.getAttribute?.("alt") ?? i.textContent).join(" ");
        return [el.getAttribute("aria-label"), labelled, label, wrap, el.getAttribute("title"), el.getAttribute("placeholder"),
          el.tagName === "INPUT" && ["submit", "button"].includes(el.type) ? el.value : "", el.textContent, img].join(" ").trim();
      };
      const controls = [...document.querySelectorAll("a[href], button, [role=button], [role=link], input:not([type=hidden]), select, textarea")].filter(visible);
      const unnamed = controls.filter((el) => !nameOf(el));
      const fields = [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]), select, textarea")].filter(visible);
      const unlabeled = fields.filter((el) => {
        const by = el.getAttribute("aria-labelledby");
        const label = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        return !(el.getAttribute("aria-label") || by || label || el.closest("label") || el.getAttribute("title"));
      });
      const imgs = [...document.images].filter((i) => visible(i) && i.getBoundingClientRect().width >= 32);
      const noAlt = imgs.filter((i) => !i.hasAttribute("alt"));
      const describe = (el) => (el.outerHTML.match(/^<[^>]*>/)?.[0] ?? el.tagName).slice(0, 120);
      return {
        textChars: (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length,
        title: document.title,
        controls: controls.length,
        unnamed: unnamed.length,
        unnamedExamples: unnamed.slice(0, 3).map(describe),
        fields: fields.length,
        unlabeled: unlabeled.length,
        unlabeledExamples: unlabeled.slice(0, 3).map(describe),
        images: imgs.length,
        noAlt: noAlt.length,
        hasMain: !!document.querySelector("main, [role=main]"),
        hasNav: !!document.querySelector("nav, [role=navigation]"),
        h1: document.querySelectorAll("h1").length,
      };
    });
    return { ...facts, requests, transferBytes };
  } finally {
    await browser.close();
  }
}

// ---------- checks ----------

function buildChecks(f) {
  const c = [];
  const add = (category, id, weight, status, title, finding, why, fix, snippet) => c.push({ category, id, weight, status, title, finding, why, fix, ...(snippet ? { snippet } : {}) });
  const { page, bots, meta, rendered } = f;
  const reached = page.status > 0 && f.browserOutcome.outcome === "ok";
  const tested = bots.filter((b) => b.live);

  // Access
  const blockedHelpers = bots.filter((b) => b.purpose !== "training" && b.robots === "blocked").map((b) => b.token);
  add("access", "robots-agents", 3,
    !f.robotsFound ? "pass" : blockedHelpers.length === 0 ? "pass" : blockedHelpers.length <= 2 ? "warn" : "fail",
    "robots.txt lets AI assistants and AI search in",
    !f.robotsFound ? "No robots.txt, so every agent is allowed by default."
      : blockedHelpers.length ? `robots.txt blocks ${list(blockedHelpers)} from this page.` : "Assistants and AI search crawlers are allowed on this page.",
    "When someone asks ChatGPT, Claude or Perplexity about your product, these agents fetch your page live. Blocking them means the answer comes from other sites, or not at all.",
    "Allow the assistant and AI search agents in robots.txt, even if you block training crawlers.",
    blockedHelpers.length ? blockedHelpers.map((t) => `User-agent: ${t}\nAllow: /`).join("\n\n") : null);

  const trainingBlocked = bots.filter((b) => b.purpose === "training" && b.robots === "blocked").map((b) => b.token);
  add("access", "robots-training", 0, "info",
    "AI training crawlers",
    trainingBlocked.length ? `Blocked from training: ${list(trainingBlocked)}.` : "No AI training crawler is blocked.",
    "Blocking training crawlers is a business choice. It doesn't stop assistants from answering questions about your site.",
    "No change needed unless your content policy says otherwise.");

  const liveBad = tested.filter((b) => b.live.outcome === "blocked" || b.live.outcome === "challenge");
  const liveBadHelpers = liveBad.filter((b) => b.purpose !== "training");
  add("access", "live-access", 4,
    !reached ? "fail" : liveBadHelpers.length ? "fail" : liveBad.length ? "warn" : "pass",
    "AI agents actually get the page",
    !reached
      ? `Even a normal browser request got ${f.browserOutcome.detail}. Bot protection is turning away automated visitors, including browser agents.`
      : liveBad.length
        ? `Turned away: ${liveBad.map((b) => `${b.token} (${b.live.detail})`).join(", ")}.`
        : `All ${tested.length} agents we tried got the page.`,
    "robots.txt is only a request. Firewalls and bot protection decide who really gets in, and they often block AI agents that robots.txt allows.",
    "In your CDN or bot-protection settings (Cloudflare, Akamai, AWS WAF and so on), allow verified AI assistants and AI search crawlers. Most offer a one-click 'verified bots' rule.");

  const paywalled = tested.filter((b) => b.live.outcome === "paywall");
  add("access", "pay-per-crawl", 1, paywalled.length ? "warn" : "pass",
    "No toll for agents",
    paywalled.length ? `${list(paywalled.map((b) => b.token))} must pay: ${paywalled[0].live.detail}.` : "No agent was asked to pay (HTTP 402).",
    "Pay-per-crawl charges AI crawlers for each page. It earns money but makes agents skip the site, so fewer AI answers mention it.",
    "Keep paid access for training crawlers, but let assistants that fetch on a user's behalf through for free.");

  add("access", "content-signals", 1, f.robots.contentSignals.length ? "pass" : "warn",
    "States how AI may use the content",
    f.robots.contentSignals.length ? `Content-Signal: ${f.robots.contentSignals[0]}` : "robots.txt has no Content-Signal line.",
    "Content Signals tell agents in one line whether they may use your pages for search, for answering live questions, and for training.",
    "Add a Content-Signal line to robots.txt.",
    "User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /");

  // Discoverability
  add("discoverability", "robots-file", 1, f.robotsFound ? "pass" : "fail",
    "Has a robots.txt", f.robotsFound ? "Found /robots.txt." : "No /robots.txt.",
    "It's the first file every crawler reads, for the rules and for where the sitemap is.",
    "Publish /robots.txt with your rules and a Sitemap: line.");
  add("discoverability", "sitemap", 2, f.sitemapFound ? "pass" : "fail",
    "Has a sitemap", f.sitemapFound ? (f.robots.sitemaps[0] ? `Sitemap listed in robots.txt: ${f.robots.sitemaps[0]}` : "Found /sitemap.xml.") : "No sitemap in robots.txt or at /sitemap.xml.",
    "A sitemap is the list of pages worth reading. Without it, agents guess by following links.",
    "Generate a sitemap.xml and point to it from robots.txt.", "Sitemap: https://www.example.com/sitemap.xml");
  add("discoverability", "llms-txt", 1, f.llmsFound ? "pass" : "warn",
    "Has an llms.txt guide", f.llmsFound ? "Found /llms.txt." : "No /llms.txt.",
    "llms.txt is a short Markdown map of your site written for AI: what you offer and links to the key pages. It's new, and not every agent reads it yet.",
    "Add /llms.txt with a one-line summary and links to your most important pages.",
    "# Example Store\n\n> Running shoes and apparel, shipped across India.\n\n## Key pages\n- [Men's shoes](https://www.example.com/men/shoes): full range with sizes\n- [Returns policy](https://www.example.com/returns): 30-day free returns");
  const metaMissing = [!meta.title && "title", !meta.description && "meta description", !meta.canonical && "canonical link"].filter(Boolean);
  add("discoverability", "meta", 2, !reached ? "info" : metaMissing.length === 0 ? "pass" : metaMissing.length === 1 ? "warn" : "fail",
    "Title, description and canonical link",
    !reached ? "Couldn't check: the page didn't load for us." : metaMissing.length ? `Missing: ${list(metaMissing)}.` : "All three are present.",
    "Agents use these to decide whether a page answers the question, and which URL to cite.",
    "Give every page a unique <title>, a meta description and a canonical link.",
    '<title>Men\'s running shoes | Example</title>\n<meta name="description" content="...">\n<link rel="canonical" href="https://www.example.com/men/running-shoes">');
  add("discoverability", "open-graph", 1, !reached ? "info" : meta.ogTitle && meta.ogDescription ? "pass" : "warn",
    "Open Graph tags", !reached ? "Couldn't check." : meta.ogTitle && meta.ogDescription ? "og:title and og:description are present." : "og:title or og:description is missing.",
    "Many agents and link previews read Open Graph tags as a clean summary of the page.",
    "Add og:title, og:description and og:image to the page head.");
  add("discoverability", "agent-files", f.agentFiles.length ? 1 : 0, f.agentFiles.length ? "pass" : "info",
    "Agent capability files (optional)",
    f.agentFiles.length ? `Found: ${list(f.agentFiles)}.` : "No API catalog, MCP server card or agent skills index.",
    "These newer files tell agents what they can *do* on your site (search, check stock, book), not just read. Worth it only if you offer an API.",
    "If you have a public API, publish /.well-known/api-catalog, and consider an MCP server so agents can act directly.");

  // Readability
  const noJs = rendered.textChars ? Math.min(1, meta.text.length / rendered.textChars) : null;
  add("readability", "no-js", 4, !reached || noJs == null ? "info" : noJs >= 0.7 ? "pass" : noJs >= 0.3 ? "warn" : "fail",
    "Content is in the HTML, not only after JavaScript",
    !reached || noJs == null ? "Couldn't compare: the page didn't load for us." : `The raw HTML holds about ${pct(noJs)} of the text a browser shows.`,
    "Most AI fetchers read the HTML and don't run JavaScript. Anything that only appears after scripts run is invisible to them.",
    "Render the main content on the server (SSR or static generation), so the first HTML response already contains it.");
  const sd = [...meta.jsonLdTypes, ...(meta.microdata ? ["microdata"] : [])];
  add("readability", "structured-data", 2, !reached ? "info" : sd.length ? "pass" : "fail",
    "Structured data (schema.org)",
    !reached ? "Couldn't check." : sd.length ? `Found: ${list(sd.slice(0, 5))}.` : "No JSON-LD or microdata.",
    "Structured data states facts (product, price, stock, rating, opening hours) in a form agents can read without guessing.",
    "Add JSON-LD for your main entity, such as Product, Organization or Article.",
    '<script type="application/ld+json">\n{"@context":"https://schema.org","@type":"Product","name":"Air Runner","offers":{"@type":"Offer","price":"7999","priceCurrency":"INR","availability":"https://schema.org/InStock"}}\n</script>');
  add("readability", "markdown", 1, f.markdownOk ? "pass" : "warn",
    "Serves Markdown to agents that ask",
    f.markdownOk ? "Asking for text/markdown returns Markdown." : "Asking for text/markdown still returns HTML.",
    "Markdown is the same content without the page code, often 80–90% fewer tokens for an agent to read.",
    "Return a Markdown version when a request sends Accept: text/markdown (some CDNs, such as Cloudflare, can do it for you).");
  const h1 = rendered.h1 ?? meta.h1;
  add("readability", "headings", 1, !reached ? "info" : h1 === 1 ? "pass" : h1 === 0 ? "fail" : "warn",
    "One clear main heading", !reached ? "Couldn't check." : `${h1} <h1> heading${h1 === 1 ? "" : "s"} on the page.`,
    "Agents use the heading outline to understand what a page is about and to jump to the right part.",
    "Use exactly one <h1> for the page topic, with <h2>/<h3> for sections.");
  add("readability", "lang", 1, !reached ? "info" : meta.lang ? "pass" : "warn",
    "Declares its language", !reached ? "Couldn't check." : meta.lang ? `lang="${meta.lang}"` : "The <html> tag has no lang attribute.",
    "Tells agents which language the content is in, for translation and for answering in the right language.",
    'Add it to the html tag: <html lang="en">.');

  // Usability for browser agents
  const r = rendered;
  const ok = reached && !r.error && r.controls != null;
  const unnamedShare = ok && r.controls ? r.unnamed / r.controls : 0;
  add("usability", "control-names", 3, !ok ? "info" : unnamedShare <= 0.02 ? "pass" : unnamedShare <= 0.1 ? "warn" : "fail",
    "Buttons and links have names",
    !ok ? "Couldn't check: the page didn't render for us." : `${r.unnamed} of ${r.controls} buttons and links (${pct(unnamedShare)}) have no readable name.${r.unnamedExamples?.length ? ` For example: ${r.unnamedExamples[0]}` : ""}`,
    "Browser agents find controls through the accessibility tree, the same way screen readers do. An icon button with no name is a button the agent can't identify.",
    "Give icon-only buttons and links an aria-label.", '<button aria-label="Add to bag"><svg ...></svg></button>');
  const noAltShare = ok && r.images ? r.noAlt / r.images : 0;
  add("usability", "alt-text", 2, !ok ? "info" : noAltShare <= 0.05 ? "pass" : noAltShare <= 0.2 ? "warn" : "fail",
    "Images have alt text", !ok ? "Couldn't check." : `${r.noAlt} of ${r.images} images (${pct(noAltShare)}) have no alt attribute.`,
    "Alt text tells an agent what a picture shows: the product, the colour, the chart's point.",
    'Add a short alt to meaningful images, and alt="" to purely decorative ones.');
  const unlabeledShare = ok && r.fields ? r.unlabeled / r.fields : 0;
  add("usability", "form-labels", 2, !ok ? "info" : !r.fields || unlabeledShare === 0 ? "pass" : unlabeledShare <= 0.25 ? "warn" : "fail",
    "Form fields have labels",
    !ok ? "Couldn't check." : r.fields ? `${r.unlabeled} of ${r.fields} form fields have no label.${r.unlabeledExamples?.length ? ` For example: ${r.unlabeledExamples[0]}` : ""}` : "No form fields on this page.",
    "Agents that search, sign up or check out need to know which box is which. A placeholder alone often isn't enough.",
    "Connect each field to a <label for=...>, or give it an aria-label.");
  add("usability", "landmarks", 1, !ok ? "info" : r.hasMain && r.hasNav ? "pass" : r.hasMain || r.hasNav ? "warn" : "fail",
    "Page regions are marked", !ok ? "Couldn't check." : `${r.hasMain ? "Has" : "No"} <main>, ${r.hasNav ? "has" : "no"} <nav>.`,
    "Landmarks let an agent skip the menu and go straight to the main content.",
    "Wrap the main content in <main> and menus in <nav>.");

  // Agentic tax
  const htmlTok = tokens((page.body ?? "").length);
  const textTok = tokens(meta.text.length);
  const overhead = htmlTok ? 1 - textTok / htmlTok : 0;
  add("tax", "html-size", 2, !reached ? "info" : page.bytes <= 100 * 1024 ? "pass" : page.bytes <= 500 * 1024 ? "warn" : "fail",
    "HTML is a reasonable size", !reached ? "Couldn't check." : `The HTML is ${kb(page.bytes)}, about ${htmlTok.toLocaleString()} tokens for an agent to read.`,
    "Agents pay per token and have limited context. Huge HTML gets cut off or skipped.",
    "Move inline scripts, styles and embedded data (large JSON blobs) out of the HTML.");
  add("tax", "token-overhead", 2, !reached || !htmlTok ? "info" : overhead <= 0.85 ? "pass" : overhead <= 0.95 ? "warn" : "fail",
    "Most of what agents read is content",
    !reached || !htmlTok ? "Couldn't check." : `Only ${pct(1 - overhead)} of the HTML is readable text (${textTok.toLocaleString()} of ${htmlTok.toLocaleString()} tokens). The rest is code agents pay for and throw away.`,
    "This is the agentic tax: tokens spent on markup and scripts instead of your content.",
    "Trim inline code, or serve a Markdown version to agents (see Readability).");
  add("tax", "ttfb", 2, page.ttfbMs == null ? "info" : page.ttfbMs <= 800 ? "pass" : page.ttfbMs <= 1800 ? "warn" : "fail",
    "Responds quickly", page.ttfbMs == null ? "No response." : `First byte after ${page.ttfbMs} ms.`,
    "Agents work on a time budget. Slow servers time out, and the agent moves on to a faster source.",
    "Cache pages at the CDN edge and speed up the server response.");
  add("tax", "redirects", 1, page.redirects <= 1 ? "pass" : page.redirects === 2 ? "warn" : "fail",
    "Few redirects", `${page.redirects} redirect${page.redirects === 1 ? "" : "s"} before the page.`,
    "Every redirect is another round trip, and some agents stop following after one or two.",
    "Link straight to the final URL, and make the bare domain redirect once, directly to it.");
  add("tax", "page-weight", 2, !ok || r.transferBytes == null ? "info" : r.transferBytes <= 2 * 1048576 ? "pass" : r.transferBytes <= 5 * 1048576 ? "warn" : "fail",
    "Light for browser agents", !ok ? "Couldn't check." : `A full load downloads ${kb(r.transferBytes)} in ${r.requests} requests.`,
    "Browser agents (computer use, agentic browsers) load the whole page, often many times per task. Heavy pages are slow and costly for them.",
    "Lazy-load below-the-fold media, drop unused scripts and trim third-party tags.");

  return c;
}

// ---------- scoring ----------

function scoreAll(checks) {
  const cats = CATEGORIES.map((cat) => {
    const all = checks.filter((c) => c.category === cat.id);
    const scored = all.filter((c) => c.status !== "info" && c.weight > 0);
    const total = scored.reduce((s, c) => s + c.weight, 0);
    const score = total ? Math.round((100 * scored.reduce((s, c) => s + c.weight * VALUE[c.status], 0)) / total) : null;
    return { ...cat, score, total, checks: all };
  });
  const live = cats.filter((c) => c.score != null);
  const weightSum = live.reduce((s, c) => s + c.weight, 0);
  const score = weightSum ? Math.round(live.reduce((s, c) => s + c.weight * c.score, 0) / weightSum) : null;
  // Points each problem costs the overall score, so the UI can list the biggest wins first.
  for (const cat of cats) {
    for (const c of cat.checks) {
      c.impact = cat.score == null || c.status === "info" || !cat.total ? 0
        : Math.round(((cat.weight / weightSum) * (c.weight / cat.total) * (1 - VALUE[c.status]) * 100) * 10) / 10;
    }
    delete cat.total;
  }
  return { score, categories: cats };
}
