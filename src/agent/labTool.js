import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { runLabTrace } from "../tools/labTrace.js";

export const labServer = createSdkMcpServer({
  name: "lab",
  version: "1.0.0",
  tools: [
    tool(
      "run_lab_trace",
      "Cold-load the URL in Chrome (mobile: 4x CPU + Slow 4G), trace it, and return pre-digested facts: LCP element and sub-parts (ms), worst layout-shift cluster with moved elements and likely causes, long tasks with their scripts, and failed DevTools insights. No raw trace data.",
      { url: z.string().url(), device: z.enum(["mobile", "desktop"]) },
      async ({ url, device }) => ({
        content: [{ type: "text", text: JSON.stringify(await runLabTrace(url, device)) }],
      })
    ),
  ],
});