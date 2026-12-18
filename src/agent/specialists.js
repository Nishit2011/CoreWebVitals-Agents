import { query } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { SpecialistAnswer } from "../schema/diagnosis.js";
import { withSpan, content, captureContent } from "../telemetry.js";

// Shared rules for every specialist's final answer. Value, source, threshold and rating are set by code.
const output = (metric) => `
facts.measured holds the ${metric} value, its source (field or lab) and its rating, all computed by code. Do not contradict them.
Final answer: ONLY one JSON object, no prose, with this shape:
{"rootCause": string, "evidence": [string], "fix": string, "confidence": "low"|"medium"|"high"}
Never invent evidence.`;

export const SPECIALISTS = {
  LCP: {
    maxTurns: 2, // no tools: read the facts, answer
    maxBudgetUsd: 0.05, // hard cost cap; this specialist normally costs about $0.02-0.035
    model: "claude-haiku-5-5", // single-turn, no tools: a small model should do; evals decide
    playbook: `You diagnose Largest Contentful Paint (LCP) only. Threshold 2500 ms, poor above 4000 ms.
Facts: field.LCP (real-user p75 ms, null if CrUX has no data); lab.lcp {valueMs, element, isImage, imageUrl, imageDiscovery, subpartsMs}; lab.failedInsights.
0. For an image LCP, check lab.lcp.imageDiscovery first. lazyLoaded: true means the LCP image has loading="lazy": always name this as a root cause, because it delays the request. inInitialHtml: false means the image is not in the HTML (CSS background or injected by JS). fetchpriorityHigh: false means it could load sooner with fetchpriority="high".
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
    maxBudgetUsd: 0.05,
    model: "claude-haiku-5-5",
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
    maxBudgetUsd: 0.1, // normally about $0.03-0.055
    playbook: `You diagnose Interaction to Next Paint (INP) only. Threshold 200 ms, poor above 500 ms.
Facts: url, device; field.INP (real-user p75 ms, null if no CrUX data); lab.longTasks from the page load (context only, not proof of INP).
1. Call list_interactions. Pick up to 5 targets a real user is likely to tap (main menu, search, tabs, add-to-cart, accordions). Skip skip-links and decorative controls.
2. Call run_interaction_trace with those selectors.
3. Explain the worst tap using its subpartsMs: high inputDelay = main thread busy before the handler (name the long task's scripts); high processing = slow event handler; high presentationDelay = heavy rendering after the handler (large DOM, layout).
4. If the field INP fails but no lab tap exceeds 200 ms, say the lab did not reproduce it, name the most likely contributors from the long tasks seen, and keep confidence at most "medium". Use "high" only when a lab tap exceeds 200 ms and one sub-part clearly dominates.
Always state in the evidence whether the value came from field or lab.`,
  },
};

// One query() call. Returns the final text and what it cost.
// Traced as one "invoke_agent" span: model, tokens, cost, stop reason, and an event per model turn
// listing the tools it asked for. The tool calls themselves are child spans (see traceTool).
function ask(prompt, options, label) {
  return withSpan(`invoke_agent ${label}`, {
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": label,
    "gen_ai.request.model": options.model ?? "sdk-default",
    "cwv.agent.max_turns": options.maxTurns,
    "cwv.agent.max_budget_usd": options.maxBudgetUsd,
  }, (span) => askInner(prompt, options, span));
}

async function askInner(prompt, options, span) {
  const started = Date.now();
  let text = "";
  let subtype = "error_no_result";
  let usage = { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, seconds: 0 };
  try {
    for await (const msg of query({ prompt, options })) {
      if (msg.type === "assistant") {
        const blocks = msg.message?.content ?? [];
        span.addEvent("assistant_turn", {
          "gen_ai.response.model": msg.message?.model ?? "",
          "cwv.turn.tool_calls": blocks.filter((b) => b.type === "tool_use").map((b) => b.name),
        });
      }
      if (msg.type === "result") {
        const u = msg.usage ?? {};
        usage = {
          turns: msg.num_turns,
          inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
          outputTokens: u.output_tokens ?? 0,
          costUsd: msg.total_cost_usd ?? 0,
          seconds: (Date.now() - started) / 1000,
        };
        subtype = msg.subtype; // "success", or why it stopped: error_max_budget_usd, error_max_turns, ...
        if (msg.subtype === "success") text = msg.result;
      }
    }
  } catch (e) {
    // The SDK throws after some error results (e.g. "Reached maximum budget").
    // If we already saw the result message, keep its cost and reason; otherwise it's a real crash.
    if (subtype === "error_no_result") throw e;
  }
  span.setAttributes({
    "gen_ai.usage.input_tokens": usage.inputTokens,
    "gen_ai.usage.output_tokens": usage.outputTokens,
    "cwv.agent.turns": usage.turns,
    "cwv.agent.cost_usd": usage.costUsd,
    "cwv.agent.stop_reason": subtype,
  });
  if (captureContent()) span.setAttribute("gen_ai.output.messages", content(text));
  return { text, usage, subtype };
}

// Pull the JSON object out of the text and check it. Returns { answer } or { error } (never throws).
export function parseAnswer(text) {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let data;
  try {
    data = JSON.parse(json);
  } catch (e) {
    return { error: `Not valid JSON: ${e.message}` };
  }
  const result = SpecialistAnswer.safeParse(data);
  return result.success ? { answer: result.data } : { error: z.prettifyError(result.error) };
}

const sum = (a, b) => ({
  turns: a.turns + b.turns, inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  costUsd: a.costUsd + b.costUsd, seconds: a.seconds + b.seconds,
});

// Run one specialist over its slice of the facts.
// A bad answer gets one retry with the exact validation error; a second bad answer throws.
// mcpServers may be a function: it runs inside the specialist's span, so the tool spans nest under it.
export function runSpecialist(metric, facts, opts = {}) {
  return withSpan(`specialist ${metric}`, { "cwv.metric": metric, "cwv.url": facts.url, "cwv.device": facts.device }, async (span) => {
    const out = await runSpecialistInner(metric, facts, opts);
    span.setAttributes({ "cwv.agent.retried": out.usage.retried, "cwv.answer.confidence": out.answer.confidence });
    return out;
  });
}

async function runSpecialistInner(metric, facts, { mcpServers = {}, allowedTools = [], disallowedTools = [] } = {}) {
  const spec = SPECIALISTS[metric];
  const systemPrompt = spec.playbook + "\n" + output(metric);

  const first = await ask(`Facts, pre-digested by code:\n${JSON.stringify(facts)}`, {
    systemPrompt,
    tools: [], // no built-in Claude Code tools (Bash, Read, ...): only our MCP tools, if any
    mcpServers: typeof mcpServers === "function" ? mcpServers() : mcpServers,
    allowedTools,
    disallowedTools,
    maxTurns: spec.maxTurns,
    maxBudgetUsd: spec.maxBudgetUsd,
    model: spec.model, // undefined = the SDK's default model (INP)
  }, `${metric}`);
  let usage = { metric, retried: false, ...first.usage };
  if (first.subtype !== "success") {
    // Over budget or out of turns: a failed run, not something a format retry can fix.
    const err = new Error(`${metric} specialist stopped early: ${first.subtype}`);
    err.usage = { metric, retried: false, ...first.usage };
    throw err;
  }
  let parsed = parseAnswer(first.text);

  if (parsed.error) {
    // The retry only fixes the format: no tools, one turn, the earlier answer and the error as input.
    const retry = await ask(
      `Your previous answer was rejected by the schema check.\n\nError:\n${parsed.error}\n\nPrevious answer:\n${first.text}\n\nReturn the corrected JSON object only.`,
      { systemPrompt, tools: [], maxTurns: 1, maxBudgetUsd: 0.03 },
      `${metric}.retry`
    );
    usage = { metric, retried: true, ...sum(first.usage, retry.usage) };
    parsed = parseAnswer(retry.text);
  }

  if (parsed.error) {
    const err = new Error(`${metric} specialist gave an invalid answer twice: ${parsed.error}`);
    err.usage = usage;
    throw err;
  }
  return { answer: parsed.answer, usage };
}
