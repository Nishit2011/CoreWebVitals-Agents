// One case per planted bug. `cause` must match the agent's rootCause + fix for the target metric.
export const CASES = [
  {
    name: "lcp-lazy-hero",
    metric: "LCP",
    planted: "LCP hero image has loading=\"lazy\"",
    cause: /lazy/i,
    denies: /not lazy|isn't lazy|is not lazy/i,
  },
  {
    name: "lcp-render-blocking",
    metric: "LCP",
    planted: "slow stylesheet in <head> blocks rendering",
    cause: /render[- ]?blocking|blocking (css|stylesheet)|stylesheet/i,
  },
  {
    name: "cls-unsized-images",
    metric: "CLS",
    planted: "images without width/height load late",
    cause: /unsized|width|height|aspect-ratio|dimensions/i,
  },
  {
    name: "inp-heavy-click",
    metric: "INP",
    planted: "\"Add to Bag\" click handler blocks for 300 ms",
    cause: /handler|processing/i,
  },
];

// Score one report against its case. Every check must pass.
export function score(testCase, report) {
  const m = report.metrics.find((x) => x.metric === testCase.metric);
  const text = m.rootCause; // the cause must be in the diagnosis itself, not only in the fix
  const checks = {
    flagged: m.rating !== "good" && m.rating !== "unknown", // the planted bug must make the metric fail
    labSource: m.source === "lab", // localhost has no CrUX data, so the value must come from the lab
    rightCause: testCase.cause.test(text) && !(testCase.denies?.test(text) ?? false),
  };
  return { pass: Object.values(checks).every(Boolean), checks, value: m.value, rating: m.rating, confidence: m.confidence, rootCause: m.rootCause };
}
