const FORM = { mobile: "PHONE", desktop: "DESKTOP" };

export async function getFieldData(url, device = "mobile") {
  // CrUX only knows public sites; local test pages (evals) have no field data.
  if (["localhost", "127.0.0.1"].includes(new URL(url).hostname)) return null;
  const res = await fetch(
    `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${process.env.CRUX_API_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, formFactor: FORM[device] }) }
  );
  if (res.status === 404) return null; // not enough real-user traffic
  if (!res.ok) throw new Error(`CrUX ${res.status}`);
  const m = (await res.json()).record.metrics;
  const p75 = (k) => m[k]?.percentiles?.p75 ?? null;
  return {
    LCP: p75("largest_contentful_paint"),
    INP: p75("interaction_to_next_paint"),
    CLS: p75("cumulative_layout_shift") && Number(p75("cumulative_layout_shift")),
  };
}