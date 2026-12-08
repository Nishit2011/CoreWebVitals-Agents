import "dotenv/config";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { getFieldData } from "../src/tools/crux.js";
import { devtoolsMcp } from "../src/tools/devtools.js";

console.log("CrUX:", await getFieldData("https://web.dev/", "mobile"));

for await (const msg of query({
  prompt: "List the tool names you have. Do not call any.",
  options: { mcpServers: devtoolsMcp, maxTurns: 1 },
})) {
  if (msg.type === "system" && msg.subtype === "init") {
    console.log("MCP tools:", msg.tools.filter((t) => t.startsWith("mcp__chrome-devtools")));
  }
}