# Core Web Vitals Agents

An AI agent that works out **why** a web page fails Core Web Vitals, not just **that** it fails. Give it a URL and a device; it collects evidence from a real Chrome and from real-user field data, finds the root cause for LCP, CLS and INP, and proposes a fix you can approve and verify.

```
URL + device
   │
   ▼
Orchestrator agent ──► [ LCP agent | CLS agent | INP agent ]
   ▲                               │
   │ tools: Chrome DevTools MCP (lab) + CrUX API (field)
   │                               ▼
   └──────────── Diagnosis report (Zod-validated JSON → React UI)
```

## Why it is built this way

- **Code gathers the numbers, the model explains them.** Performance traces are huge. Code extracts the facts that matter (the LCP element and its sub-parts, layout-shift culprits, long tasks and their handlers) and the agents reason only over those. Raw trace events never reach the model, which keeps runs cheap and accurate.
- **Field data outranks lab data.** Google scores a site on p75 real-user data from the Chrome UX Report, so when CrUX and a lab trace disagree, CrUX wins. Every result says which source it came from.
- **INP is handled on its own terms.** A page-load trace has no user input, so the agent scripts interactions (for example clicking "Add to Bag") while tracing, or falls back to field INP.
- **Specialists, not one giant prompt.** An orchestrator delegates to LCP, CLS and INP agents, each with a focused playbook and a small context, then merges their findings.
- **Structured output is a contract.** Every answer must parse against a Zod schema (value, threshold, rating, source, root cause, evidence, fix, confidence). A run whose output fails validation is a failed run.
- **Evals gate prompt changes.** Test pages with planted bugs (lazy-loaded hero image, render-blocking CSS, unsized images, a 300 ms click handler) check that the agent names the right cause. Any change to a prompt or playbook must pass the suite.
- **Fixes are human-approved.** The agent proposes, a person approves, and the page is re-measured to confirm the fix worked.

## Stack

Claude Agent SDK · Chrome DevTools MCP · CrUX API · `@paulirish/trace_engine` · Puppeteer · Zod · React + Vite · Node.js (ESM)

## Run it

```bash
npm install
# .env
#   ANTHROPIC_API_KEY=...   Claude Agent SDK
#   CRUX_API_KEY=...        Chrome UX Report field data
#   CHROME_PATH=...         optional, path to Chrome

node scripts/run.js https://web.dev/ mobile --multi   # diagnose a page (orchestrator + specialists)
npm run report                                         # React report UI
npm run evals                                          # planted-bug eval suite
node scripts/approve.js reports/<report>.json          # approve proposed fixes
node scripts/verify.js reports/approvals/<report>.json # re-measure and confirm
```

### Observability (OpenTelemetry)

Every run can emit a trace: one root span per diagnosis (and one per Agentic Fitment audit, with a child span per HTTP probe), with child spans for the evidence gathering (CrUX, each Chrome trace run), each specialist agent (model, tokens, cost, stop reason, retry), and **every tool call** the model makes (`execute_tool <name>`: arguments, duration, result size, errors). Span names and `gen_ai.*` attributes follow the OpenTelemetry GenAI conventions; project-specific ones are prefixed `cwv.`.

```bash
# local Jaeger: UI at http://localhost:16686
docker run --rm -p 16686:16686 -p 4318:4318 jaegertracing/all-in-one

OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 node scripts/run.js https://web.dev/ mobile --multi
```

| Env var | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Send traces to any OTLP/HTTP collector (Jaeger, Tempo, Honeycomb, ...). `OTEL_EXPORTER_OTLP_HEADERS` is honoured for auth. |
| `OTEL_TRACES_EXPORTER=console` | Print spans to the terminal instead (or as well). |
| `OTEL_SERVICE_NAME` | Defaults to `corewebvitals-agents`. |
| `OTEL_CAPTURE_CONTENT=1` | Also record tool results and agent answers (truncated to 4 KB). Off by default. |

With none of these set, telemetry is a no-op. `scripts/run.js` prints the `[trace]` id, and eval rows and queue jobs carry a `traceId`, so a failed eval can be opened straight in the trace UI.

Thresholds used: **LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1**.

## Status

Steps 1–9 of the [build plan](./TODO.md) are complete (contract, data layer, single agent, trace pre-digestion, INP, specialist agents, structured output, evals, human-in-the-loop verification). Next: production hardening — median of three traces, token caps per run, and a CI check against a performance budget on each pull request.

See [`CLAUDE.md`](./CLAUDE.md) for the full architecture and rules.
