import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { getFieldData } from "../tools/crux.js";

export const cruxServer = createSdkMcpServer({
  name: "crux",
  version: "1.0.0",
  tools: [
    tool(
      "get_field_data",
      "Get real-user p75 LCP (ms), INP (ms) and CLS for a URL from CrUX. Returns null if the URL has too little traffic.",
      { url: z.string().url(), device: z.enum(["mobile", "desktop"]) },
      async ({ url, device }) => ({
        content: [{ type: "text", text: JSON.stringify(await getFieldData(url, device)) }],
      })
    ),
  ],
});