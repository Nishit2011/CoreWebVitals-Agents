import { runLabTrace } from "../tools/labTrace.js";
import { listInteractions, runInteractionTrace } from "../tools/interactions.js";
import { rate } from "../schema/diagnosis.js";

// Lab measurement of one metric, by code only. Used for the "before" snapshot at approval time
// and the "after" check at verify time, so both sides are measured the same way.
export async function measureLab(url, device, metric) {
  if (metric === "INP") {
    const targets = await listInteractions(url, device);
    const r = await runInteractionTrace(url, device, targets.slice(0, 5).map((t) => t.selector));
    return { metric, value: r.labInpMs, rating: rate("INP", r.labInpMs), failedInsights: [], worstTarget: r.worstTarget ?? null };
  }
  const lab = await runLabTrace(url, device);
  const value = metric === "LCP" ? lab.lcp.valueMs : lab.cls.value;
  return { metric, value, rating: rate(metric, value), failedInsights: lab.failedInsights.map((i) => i.name) };
}

// Compare before and after. "confirmed" = the metric now passes in the lab.
export function verdict(before, after) {
  const goneInsights = before.failedInsights.filter((n) => !after.failedInsights.includes(n));
  const newInsights = after.failedInsights.filter((n) => !before.failedInsights.includes(n));
  let result;
  if (after.rating === "good") result = "confirmed";
  else if (after.value != null && before.value != null && after.value < before.value * 0.9) result = "improved, still failing";
  else result = "not fixed";
  return { result, before: before.value, after: after.value, ratingAfter: after.rating, goneInsights, newInsights };
}
