import { query } from "@anthropic-ai/claude-agent-sdk";
import { MetricDiagnosis } from "../schema/diagnosis.js";

// Shared rules for every specialist's final answer: one MetricDiagnosis object.
const output = (metric) => `
Final answer: ONLY one JSON object, no prose, with this shape:
{"metric": "${metric}", "value": number|null, "source": "lab"|"field", "threshold": number,
 "rating": "good"|"needs-improvement"|"poor"|"unknown", "rootCause": string, "evidence": [string],
 "fix": string, "confidence": "low"|"medium"|"high"}
Use the field value when it is not null (source "field"); otherwise use the lab value (source "lab").
Rating: good <= threshold, poor above the poor limit, needs-improvement in between. Never invent evidence.`;

export const SPECIALISTS = {
  LCP: {
    maxTurns: 2, // no tools: read the facts, answer
    playbook: `You diagnose Largest Contentful Paint (LCP) only. Threshold 2500 ms, poor above 4000 ms.
Facts: field.LCP (real-user p75 ms, null if CrUX has no data); lab.lcp {valueMs, element, isImage, imageUrl, subpartsMs}; lab.failedInsights.
1. The largest sub-part is the likely cause:
   - ttfb: slow server, service worker startup, redirects, no CDN/edge caching
   - loadDelay: LCP image discovered late (lazy-loaded, CSS background, injected by JS, no preload or fetchpriority="high")
   - loadDuration: image too large or badly compressed
   - renderDelay: render-blocking CSS/JS, web fonts with font-display: block, long main-thread tasks
2. Support the cause with failedInsights (DocumentLatency, LCPDiscovery, RenderBlocking, FontDisplay, ImageDelivery).
3. If lab and field disagree, say so; the field value decides the rating.
Confidence "high" only when one sub-part clearly dominates and an insight supports it.`,
  },
  CLS: {
    maxTurns: 2,
    playbook: `You diagnose Cumulative Layout Shift (CLS) only. Threshold 0.1, poor above 0.25.
Facts: field.CLS (real-user p75, null if no CrUX data); lab.cls {value, worstClusterScore, topShifts[{atMs, score, movedElements, likelyCauses}]}; lab.failedInsights.
1. The highest-scoring shift and its likelyCauses point to the fix:
   - unsized image: add width/height or CSS aspect-ratio
   - web font: font-display: optional, or fallback metric overrides (size-adjust, ascent-override), and preload the font
   - injected iframe or late content (ads, banners): reserve space with min-height
   - non-composited animation: animate transform/opacity instead of layout properties
2. "#text" in movedElements means text nodes moved, usually because of a font swap.
3. If the field CLS fails but the lab shows little shift, say the shifts likely happen after load (scrolling, late ads, interactions), which a load trace does not capture, and keep confidence at most "medium".`,
  },
  INP: {
    maxTurns: 6, // list targets, trace taps, answer
    playbook: `You diagnose Interaction to Next Paint (INP) only. Threshold 200 ms, poor above 500 ms.
Facts: url, device; field.INP (real-user p75 ms, null if no CrUX data); lab.longTasks from the page load (context only, not proof of INP).
1. Call list_interactions. Pick up to 5 targets a real user is likely to tap (main menu, search, tabs, add-to-cart, accordions). Skip skip-links and decorative controls.
2. Call run_interaction_trace with those selectors.
3. Explain the worst tap using its subpartsMs: high inputDelay = main thread busy before the handler (name the long task's scripts); high processing = slow event handler; high presentationDelay = heavy rendering after the handler (large DOM, layout).
4. If the field INP fails but no lab tap exceeds 200 ms, say the lab did not reproduce it, name the most likely contributors from the long tasks seen, and keep confidence at most "medium". Use "high" only when a lab tap exceeds 200 ms and one sub-part clearly dominates.
Always state in the evidence whether the value came from field or lab.`,
  },
};

// Run one specialist over its slice of the facts. Returns its validated diagnosis and what it cost.
export async function runSpecialist(metric, facts, { mcpServers = {}, allowedTools = [], disallowedTools = [] } = {}) {
  const spec = SPECIALISTS[metric];
  const started = Date.now();
  let text = "";
  let usage = null;
  for await (const msg of query({
    prompt: `Facts, pre-digested by code:\n${JSON.stringify(facts)}`,
    options: {
      systemPrompt: spec.playbook + "\n" + output(metric),
      tools: [], // no built-in Claude Code tools (Bash, Read, ...): only our MCP tools, if any
      mcpServers,
      allowedTools,
      disallowedTools,
      maxTurns: spec.maxTurns,
    },
  })) {
    if (msg.type === "result") {
      const u = msg.usage ?? {};
      usage = {
        metric,
        turns: msg.num_turns,
        inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        outputTokens: u.output_tokens ?? 0,
        costUsd: msg.total_cost_usd ?? 0,
        seconds: (Date.now() - started) / 1000,
      };
      if (msg.subtype === "success") text = msg.result;
    }
  }
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return { diagnosis: MetricDiagnosis.parse(JSON.parse(json)), usage };
}