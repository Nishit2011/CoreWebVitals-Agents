# CLAUDE.md

Guidance for Claude (and humans) working in this repository.

## What this project is

A Core Web Vitals diagnosis agent. Given a URL and a device (`mobile` or `desktop`), it gathers evidence, works out *why* LCP, CLS or INP is bad, and returns a structured diagnosis with fixes.

- **Lab evidence:** performance traces from a real Chrome, via Chrome DevTools MCP.
- **Field evidence:** p75 real-user data from the Chrome UX Report (CrUX) API. Field data is what Google actually scores a site on, so it outranks lab numbers when they disagree.

Guiding split: **code collects and calculates the numbers; the LLM works out the cause from them.**

## Architecture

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

Think of it like a Node backend:

| Layer | Role | Backend analogy |
|---|---|---|
| Orchestrator agent | Runs the diagnosis, delegates per metric, merges results | Controller |
| LCP / CLS / INP agents | Focused playbook + small context per metric | Services |
| Chrome DevTools MCP, CrUX API, trace-summary code | Gather and pre-digest evidence | Data layer |

Start with **one agent** with a diagnosis playbook. Split into the orchestrator + specialists only once the single agent works (see `TODO.md`, step 6).

## Stack

- **Language:** JavaScript / Node.js
- **Agent runtime:** Claude Agent SDK
- **Lab data:** Chrome DevTools MCP — `performance_start_trace`, `performance_stop_trace`, `performance_analyze_insight`, `take_memory_snapshot`, `list_network_requests`, `get_network_request`
- **Field data:** CrUX API (the performance tools can also fetch CrUX data for traced URLs)
- **Output validation:** Zod
- **Report UI:** React

## Output contract

Input: `{ url, device: "mobile" | "desktop" }`.

Output, for each metric (LCP, CLS, INP):

- `value` and `threshold`, plus pass/fail — thresholds: **LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1**
- `source` of the value (field p75 or lab)
- `rootCause` and the `evidence` that supports it
- `fix` and a `confidence` level

The Zod schema is the single source of truth for this contract. Every agent's final answer must parse against it; a run whose output fails validation is a failed run.

## Key rules

1. **Never send raw traces to the LLM.** Traces are huge. Code (or the MCP's own trace summary / `performance_analyze_insight`) extracts the facts, and the LLM reasons only over those:
   - LCP element and LCP sub-parts: TTFB, load delay, load duration, render delay
   - elements that caused layout shifts, with scores
   - long tasks and the event handlers behind them
   This matters most for cost and accuracy.
2. **Trace a cold load.** Start traces with reload on.
3. **Don't use `lighthouse_audit` for diagnosis.** It excludes performance.
4. **INP needs interactions.** A page-load trace has no user input, so it can't measure INP. Either script interactions while tracing (e.g. click "Add to Bag", then inspect long tasks and handlers) or use CrUX field INP. Say which one a result came from.
5. **Validate all agent output with Zod** before it reaches the UI, tests or comparisons.
6. **Evals gate prompt changes.** Any change to a system prompt or playbook must be followed by a run of the eval suite (planted-bug test pages); a regression in root-cause accuracy blocks the change.
7. **Fixes are human-approved.** The agent proposes; a person approves; the agent re-traces to confirm the fix worked (e.g. the `RenderBlocking` insight is gone).
8. **Lab numbers are noisy.** For production runs, emulate throttled CPU/network on mobile, take the median of 3 traces, and cap tokens per run.

## Observability

Agents are traced with OpenTelemetry (`src/telemetry.js`); see the README for how to turn it on. Rules:

- Wrap every new MCP tool handler in `traceTool(server, name, handler)`, and every new agent call in a span (`withSpan`), so each tool call and agent run shows up in the trace.
- Create MCP servers inside the span they belong to (tool spans attach to the context active at creation).
- Never put raw traces or secrets in span attributes. Tool results are recorded only when `OTEL_CAPTURE_CONTENT=1`, truncated.

## Plan

The step-by-step build plan lives in [`TODO.md`](./TODO.md). Keep it up to date as steps are completed.
