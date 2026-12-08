import "dotenv/config";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { DiagnosisInput, DiagnosisReport } from "../schema/diagnosis.js";
import { labServer } from "./labTool.js";
import { cruxServer } from "./cruxTool.js";
import { PLAYBOOK } from "./playbook.js";

export async function diagnose(input) {
  const { url, device } = DiagnosisInput.parse(input);
  let text = "";
  for await (const msg of query({
    prompt: `Diagnose Core Web Vitals for ${url} on ${device}.`,
    options: {
      systemPrompt: PLAYBOOK,
      mcpServers: { lab: labServer, crux: cruxServer },
      allowedTools: ["mcp__lab__*", "mcp__crux__*"],
      maxTurns: 10,
      tools: [], // no built-in Claude Code tools: only our MCP tools
    },
  })) {
    if (msg.type === "result") {
      const u = msg.usage ?? {};
      console.error(`[usage] turns=${msg.num_turns} in=${u.input_tokens} cacheRead=${u.cache_read_input_tokens} cacheWrite=${u.cache_creation_input_tokens} out=${u.output_tokens} cost=$${msg.total_cost_usd?.toFixed(4)}`);
      if (msg.subtype === "success") text = msg.result;
    }
  }
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return DiagnosisReport.parse(JSON.parse(json));
}