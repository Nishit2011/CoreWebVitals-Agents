# TODO — Build plan

The 10 build steps for the Core Web Vitals agent. See [`CLAUDE.md`](./CLAUDE.md) for the architecture and rules.

> **Status:** Steps 1–9 complete. **Next up: step 10 (productionize).**

## 1. Define the output first — ✅ done
- [x] Input contract: `{ url, device: "mobile" | "desktop" }`
- [x] Per-metric output: value vs threshold (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1), pass/fail, source (field/lab)
- [x] Per-metric output: root cause + evidence
- [x] Per-metric output: fix + confidence level
- [x] Write the contract down as the Zod schema (finalized in step 7)

## 2. Build the data layer (tools) — ✅ done
- [x] Node project scaffold (package.json, Claude Agent SDK, Zod)
- [x] Chrome DevTools MCP wired up: `performance_start_trace`, `performance_stop_trace`, `performance_analyze_insight`, `take_memory_snapshot`, `list_network_requests`, `get_network_request`
- [x] Traces run with reload on (cold load)
- [x] CrUX field data (p75) via the CrUX API (API key in env)
- [x] Don't use `lighthouse_audit` for diagnosis (it excludes performance)

## 3. Start with one agent — ✅ done
- [x] Single Claude Agent SDK agent
- [x] System prompt as a "diagnosis playbook": what to check per metric, in what order
- [x] Tool loop: call tool → read result → pick next tool → stop when evidence is enough

## 4. Keep raw traces out of the LLM — ✅ done
- [x] Code (or MCP trace summary) extracts the LCP element
- [x] Extract LCP sub-parts: TTFB, load delay, load duration, render delay
- [x] Extract layout-shift culprits (element + score)
- [x] Extract long tasks
- [x] Agent tools return only these facts, never raw trace events
- [x] Measure tokens per run before/after

## 5. Handle INP on its own terms — ✅ done
- [x] Option A: script interactions while tracing (e.g. click "Add to Bag"), then inspect long tasks + event handlers
- [x] Option B: fall back to CrUX field INP
- [x] Report which source each INP result came from

## 6. Split into specialist agents — ✅ done
- [x] Orchestrator agent that delegates and merges
- [x] LCP subagent with focused playbook
- [x] CLS subagent with focused playbook
- [x] INP subagent with focused playbook
- [ ] Compare latency and tokens against the single agent

## 7. Use structured output — ✅ done
- [x] Zod schema matching step 1 (with `rating`, `rate()`, `measured()` helpers)
- [x] Validate every agent answer; treat a validation failure as a failed run
- [x] React report UI (`ui/` folder, `npm run report`)

## 8. Write evals — ✅ done
- [x] Test page: lazy-loaded hero image (LCP)
- [x] Test page: render-blocking CSS (LCP)
- [x] Test page: images without width/height (CLS)
- [x] Test page: heavy click handler (INP)
- [x] Scorer: did the agent name the right root cause?
- [x] Rerun the suite on every prompt change

## 9. Verify fixes (human in the loop) — ✅ done
- [x] Agent proposes a fix
- [x] Human approves (`scripts/approve.js`)
- [x] Fix is applied
- [x] Agent re-traces and confirms (`scripts/verify.js`)

## 10. Productionize — ⏭ next
- [x] Emulate throttled CPU and network for mobile (Puppeteer: 4× CPU, Slow 4G)
- [ ] Run 3 traces, take the median
- [ ] Cap tokens per run
- [ ] Later: run in CI on each PR against a performance budget
