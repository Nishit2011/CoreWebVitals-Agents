import "dotenv/config";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { DiagnosisInput, DiagnosisReport } from "../schema/diagnosis.js";
import { devtoolsMcp } from "../tools/devtools.js";
import { cruxServer } from "./cruxTool.js";
import { PLAYBOOK } from "./playbook.js";

export async function diagnose(input) {
  const { url, device } = DiagnosisInput.parse(input);
  let text = "";
  for await (const msg of query({
    prompt: `Diagnose Core Web Vitals for ${url} on ${device}.`,
    options: {
      systemPrompt: PLAYBOOK,
      mcpServers: { ...devtoolsMcp, crux: cruxServer },
      allowedTools: ["mcp__chrome-devtools__*", "mcp__crux__*"],
      maxTurns: 25,
    },
  })) {
    if (msg.type === "result" && msg.subtype === "success") text = msg.result;
  }
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return DiagnosisReport.parse(JSON.parse(json));
}