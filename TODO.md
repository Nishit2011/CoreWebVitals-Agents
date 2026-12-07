# TODO — Build plan

The 10 build steps for the Core Web Vitals agent. See [`CLAUDE.md`](./CLAUDE.md) for the architecture and rules.

> **Status note:** Steps 2 and 3 are reported as covered by the existing local setup (Chrome DevTools MCP + a single Claude Agent SDK agent). That code is **not in this repository yet**, so they are marked "done locally" until it's committed. Next up: steps 4 and 5.

## 1. Define the output first
- [ ] Input contract: `{ url, device: "mobile" | "desktop" }`
- [ ] Per-metric output: value vs threshold (LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1), pass/fail, source (field/lab)
- [ ] Per-metric output: root cause + evidence
- [ ] Per-metric output: fix + confidence level
- [ ] Write the contract down as the Zod schema (finalized in step 7)

## 2. Build the data layer (tools) — ✅ done locally, not yet in repo
- [x] Chrome DevTools MCP wired up: `performance_start_trace`, `performance_stop_trace`, `performance_analyze_insight`, `take_memory_snapshot`, `list_network_requests`, `get_network_request`
- [x] Traces run with reload on (cold load)
- [x] CrUX field data (p75) available via the performance tools / CrUX API
- [x] `lighthouse_audit` not used for diagnosis (it excludes performance)
- [ ] Commit the setup to this repo

## 3. Start with one agent — ✅ done locally, not yet in repo
- [x] Single Claude Agent SDK agent
- [x] System prompt as a "diagnosis playbook": what to check per metric, in what order
- [x] Tool loop: call tool → read result → pick next tool → stop when evidence is enough
- [ ] Commit the agent to this repo

## 4. Keep raw traces out of the LLM — ⏭ next
- [ ] Code (or MCP trace summary) extracts the LCP element
- [ ] Extract LCP sub-parts: TTFB, load delay, load duration, render delay
- [ ] Extract layout-shift culprits (element + score)
- [ ] Extract long tasks
- [ ] Agent tools return only these facts, never raw trace events
- [ ] Measure tokens per run before/after

## 5. Handle INP on its own terms — ⏭ next
- [ ] Option A: script interactions while tracing (e.g. click "Add to Bag"), then inspect long tasks + event handlers
- [ ] Option B: fall back to CrUX field INP
- [ ] Report which source each INP result came from

## 6. Split into specialist agents (only after step 3 works)
- [ ] Orchestrator agent that delegates and merges
- [ ] LCP subagent with focused playbook
- [ ] CLS subagent with focused playbook
- [ ] INP subagent with focused playbook
- [ ] Compare latency and tokens against the single agent

## 7. Use structured output
- [ ] Zod schema matching step 1
- [ ] Validate every agent answer; treat a validation failure as a failed run
- [ ] React report that renders the validated JSON

## 8. Write evals
- [ ] Test page: lazy-loaded hero image (LCP)
- [ ] Test page: render-blocking CSS (LCP)
- [ ] Test page: images without width/height (CLS)
- [ ] Test page: heavy click handler (INP)
- [ ] Scorer: did the agent name the right root cause?
- [ ] Rerun the suite on every prompt change

## 9. Verify fixes (human in the loop)
- [ ] Agent proposes a fix
- [ ] Human approves
- [ ] Fix is applied
- [ ] Agent re-traces and confirms (e.g. `RenderBlocking` insight no longer present)

## 10. Productionize
- [ ] Emulate throttled CPU and network for mobile
- [ ] Run 3 traces, take the median
- [ ] Cap tokens per run
- [ ] Later: run in CI on each PR against a performance budget
