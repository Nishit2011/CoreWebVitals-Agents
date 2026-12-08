import { listInteractions, runInteractionTrace } from "../src/tools/interactions.js";
const [url = "https://web.dev/", device = "mobile"] = process.argv.slice(2);
const list = await listInteractions(url, device);
console.log("targets:", JSON.stringify(list, null, 1));
const result = await runInteractionTrace(url, device, list.slice(0, 5).map((t) => t.selector));
console.log(JSON.stringify(result, null, 2));
console.error("bytes:", JSON.stringify(result).length);