// A small robots.txt reader (RFC 9309): groups, Allow/Disallow with * and $, longest match wins,
// Allow wins a tie. Also collects Sitemap: lines and Content-Signal: lines.

export function parseRobots(text = "") {
  const groups = [];
  const sitemaps = [];
  const contentSignals = [];
  let current = null;
  let lastWasAgent = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();

    if (key === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === "sitemap") sitemaps.push(value);
    else if (key === "content-signal") contentSignals.push(value);
    else if ((key === "allow" || key === "disallow") && current) current.rules.push({ allow: key === "allow", path: value });
  }
  return { groups, sitemaps, contentSignals };
}

// The group that applies to a crawler token: the most specific named group, else "*".
function groupFor(robots, token) {
  const t = token.toLowerCase();
  const named = robots.groups.filter((g) => g.agents.some((a) => a !== "*" && t.includes(a)));
  if (named.length) return { group: named.sort((a, b) => longest(b) - longest(a))[0], named: true };
  const star = robots.groups.find((g) => g.agents.includes("*"));
  return { group: star ?? null, named: false };
}
const longest = (g) => Math.max(...g.agents.map((a) => a.length));

const toRegex = (path) =>
  new RegExp("^" + path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$").replace(/\$$/, "$"));

// "allowed" | "blocked", and whether a rule names this crawler specifically.
export function isAllowed(robots, token, path) {
  const { group, named } = groupFor(robots, token);
  if (!group) return { verdict: "allowed", named: false, rule: null };
  let best = null;
  for (const r of group.rules) {
    if (r.path === "") continue; // "Disallow:" with no path allows everything
    if (!toRegex(r.path).test(path)) continue;
    const len = r.path.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { ...r, len };
  }
  return { verdict: !best || best.allow ? "allowed" : "blocked", named, rule: best ? `${best.allow ? "Allow" : "Disallow"}: ${best.path}` : null };
}
