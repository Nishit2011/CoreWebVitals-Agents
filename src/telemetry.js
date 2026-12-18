import { context, trace, SpanStatusCode, isSpanContextValid } from "@opentelemetry/api";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { BatchSpanProcessor, SimpleSpanProcessor, ConsoleSpanExporter } from "@opentelemetry/sdk-trace-base";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";

// OpenTelemetry for the agents. Like the rest of this repo, it is plain Node: no auto-instrumentation magic.
//
//   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318   send traces to Jaeger / Tempo / Honeycomb / any OTLP collector
//   OTEL_TRACES_EXPORTER=console                        print spans to stderr (quick local look)
//   OTEL_SERVICE_NAME=cwv-agents                        optional, defaults to "corewebvitals-agents"
//   OTEL_CAPTURE_CONTENT=1                              also record tool results and agent answers (truncated)
//
// With none of these set, everything below is a no-op: the OTel API hands out non-recording spans.

const SERVICE = "corewebvitals-agents";
const MAX_CONTENT = 4000;
const captureContent = () => ["1", "true"].includes(process.env.OTEL_CAPTURE_CONTENT ?? "");

let provider = null;

export function initTelemetry() {
  if (provider) return;
  const endpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const consoleOut = process.env.OTEL_TRACES_EXPORTER === "console";
  if (!endpoint && !consoleOut) return;

  const spanProcessors = [];
  // The exporter reads OTEL_EXPORTER_OTLP_ENDPOINT / _HEADERS itself and appends /v1/traces.
  if (endpoint) spanProcessors.push(new BatchSpanProcessor(new OTLPTraceExporter()));
  if (consoleOut) spanProcessors.push(new SimpleSpanProcessor(new ConsoleSpanExporter()));

  provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ "service.name": process.env.OTEL_SERVICE_NAME || SERVICE }),
    spanProcessors,
  });
  provider.register();
  process.once("beforeExit", () => { shutdownTelemetry(); });
}

// Flush buffered spans. Call before a script ends; harmless if telemetry is off.
export async function shutdownTelemetry() {
  const p = provider;
  provider = null;
  if (p) await p.shutdown().catch((e) => console.error(`[otel] shutdown failed: ${e.message}`));
}

initTelemetry();

export const tracer = trace.getTracer(SERVICE);

// Run fn inside a new span that is the active context (children attach to it).
// Ends the span, and marks it as an error if fn throws. fn receives the span.
export async function withSpan(name, attributes, fn) {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (e) {
      fail(span, e);
      throw e;
    } finally {
      span.end();
    }
  });
}

export function fail(span, error) {
  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message ?? String(error) });
}

// null when telemetry is off (the span is then non-recording and has no real id)
export const traceIdOf = (span) => (isSpanContextValid(span.spanContext()) ? span.spanContext().traceId : null);

const clip = (s) => (s.length > MAX_CONTENT ? `${s.slice(0, MAX_CONTENT)}… [+${s.length - MAX_CONTENT} chars]` : s);
export const content = (value) => clip(typeof value === "string" ? value : JSON.stringify(value));
export { captureContent };

// Wrap an MCP tool handler so every call the model makes is a span: name, arguments, duration,
// size of what went back, errors. The handler runs in the SDK's callback, not in our async chain,
// so we pin the parent to the context that was active when the server was created.
export function traceTool(server, name, handler) {
  const parent = context.active();
  return (args, extra) =>
    context.with(parent, () =>
      tracer.startActiveSpan(`execute_tool ${name}`, {
        attributes: {
          "gen_ai.operation.name": "execute_tool",
          "gen_ai.tool.name": name,
          "gen_ai.tool.type": "function",
          "cwv.tool.server": server,
          "gen_ai.tool.call.arguments": JSON.stringify(args),
        },
      }, async (span) => {
        try {
          const result = await handler(args, extra);
          const text = result?.content?.map((c) => c.text ?? "").join("") ?? "";
          span.setAttribute("cwv.tool.result_bytes", Buffer.byteLength(text));
          if (captureContent()) span.setAttribute("gen_ai.tool.call.result", clip(text));
          if (result?.isError) span.setStatus({ code: SpanStatusCode.ERROR, message: "tool returned isError" });
          return result;
        } catch (e) {
          fail(span, e);
          throw e;
        } finally {
          span.end();
        }
      })
    );
}
