import "dotenv/config";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { DiagnosisInput, DiagnosisReport } from "../schema/diagnosis.js";
import { createLabServer } from "./labTool.js";
import { createCruxServer } from "./cruxTool.js";
import { PLAYBOOK } from "./playbook.js";
import { withSpan } from "../telemetry.js";

export function diagnose(input) {
  const { url, device } = DiagnosisInput.parse(input);
  return withSpan("diagnosis single", {
    "gen_ai.operation.name": "invoke_agent",
    "gen_ai.agent.name": "single",
    "cwv.url": url,
    "cwv.device": device,
    "cwv.mode": "single",
  }, async (span) => {
    let text = "";
    // Servers are created inside the span so their tool-call spans nest under it.
    for await (const msg of query({
      prompt: `Diagnose Core Web Vitals for ${url} on ${device}.`,
      options: {
        systemPrompt: PLAYBOOK,
        mcpServers: { lab: createLabServer(), crux: createCruxServer() },
        allowedTools: ["mcp__lab__*", "mcp__crux__*"],
        maxTurns: 10,
        tools: [], // no built-in Claude Code tools: only our MCP tools
      },
    })) {
      if (msg.type === "assistant") {
        const calls = (msg.message?.content ?? []).filter((b) => b.type === "tool_use").map((b) => b.name);
        span.addEvent("assistant_turn", { "gen_ai.response.model": msg.message?.model ?? "", "cwv.turn.tool_calls": calls });
      }
      if (msg.type === "result") {
        const u = msg.usage ?? {};
        console.error(`[usage] turns=${msg.num_turns} in=${u.input_tokens} cacheRead=${u.cache_read_input_tokens} cacheWrite=${u.cache_creation_input_tokens} out=${u.output_tokens} cost=$${msg.total_cost_usd?.toFixed(4)}`);
        span.setAttributes({
          "gen_ai.usage.input_tokens": (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
          "gen_ai.usage.output_tokens": u.output_tokens ?? 0,
          "cwv.agent.turns": msg.num_turns,
          "cwv.agent.cost_usd": msg.total_cost_usd ?? 0,
          "cwv.agent.stop_reason": msg.subtype,
        });
        if (msg.subtype === "success") text = msg.result;
      }
    }
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    return DiagnosisReport.parse(JSON.parse(json));
  });
}
