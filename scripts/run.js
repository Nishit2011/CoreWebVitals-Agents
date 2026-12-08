import { diagnose } from "../src/agent/diagnose.js";
import { diagnoseMulti } from "../src/agent/orchestrator.js";

const args = process.argv.slice(2);
const multi = args.includes("--multi");
const [url = "https://web.dev/", device = "mobile"] = args.filter((a) => !a.startsWith("--"));

const started = Date.now();
const report = await (multi ? diagnoseMulti : diagnose)({ url, device });
console.error(`[time] ${multi ? "multi" : "single"}: ${((Date.now() - started) / 1000).toFixed(0)}s`);
console.log(JSON.stringify(report, null, 2));