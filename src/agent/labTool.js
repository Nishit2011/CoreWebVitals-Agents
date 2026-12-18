import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { runLabTrace } from "../tools/labTrace.js";
import { listInteractions, runInteractionTrace } from "../tools/interactions.js";
import { traceTool } from "../telemetry.js";

const asText = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const input = { url: z.string().url(), device: z.enum(["mobile", "desktop"]) };

// onInteractions lets code read the tap results directly, so the lab INP number never passes through the LLM.
export function createLabServer({ onInteractions } = {}) {
  return createSdkMcpServer({
    name: "lab",
    version: "1.0.0",
    tools: [
      tool(
        "run_lab_trace",
        "Cold-load the URL in Chrome (mobile: 4x CPU + Slow 4G), trace it, and return pre-digested facts: LCP element and sub-parts (ms), worst layout-shift cluster with moved elements and likely causes, long tasks with their scripts, and failed DevTools insights. No raw trace data.",
        input,
        traceTool("lab", "run_lab_trace", async ({ url, device }) => asText(await runLabTrace(url, device)))
      ),
      tool(
        "list_interactions",
        "Load the page and list up to 25 visible, tappable elements that do not navigate away (buttons, menus, tabs, toggles), each with a selector. Use it to choose what to pass to run_interaction_trace.",
        input,
        traceTool("lab", "list_interactions", async ({ url, device }) => asText(await listInteractions(url, device)))
      ),
      tool(
        "run_interaction_trace",
        "Load the page, then trace while tapping up to 5 selectors from list_interactions. Returns per tap: latency, INP sub-parts (input delay, processing, presentation delay) and overlapping long tasks with their scripts, plus the worst tap as labInpMs. Lab only: it covers just the taps you choose.",
        { ...input, selectors: z.array(z.string()).min(1).max(5) },
        traceTool("lab", "run_interaction_trace", async ({ url, device, selectors }) => {
          const result = await runInteractionTrace(url, device, selectors);
          onInteractions?.(result);
          return asText(result);
        })
      ),
    ],
  });
}

