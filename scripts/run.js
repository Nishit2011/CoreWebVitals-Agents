import { diagnose } from "../src/agent/diagnose.js";
const url = process.argv[2] ?? "https://web.dev/";
const device = process.argv[3] ?? "mobile";
console.log(JSON.stringify(await diagnose({ url, device }), null, 2));