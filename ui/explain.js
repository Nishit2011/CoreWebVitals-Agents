// Plain-language text for the UI. No LLM here: these are fixed explanations, so they never change a diagnosis.

export const APP_NAME = "Vitalis";

export const METRICS = {
  LCP: {
    name: "Loading",
    question: "How fast does the main content appear?",
    about:
      "Largest Contentful Paint (LCP) is the moment the biggest thing on screen, usually the main image or headline, finishes showing. Visitors judge a page as slow or fast mostly by this.",
    good: 2500,
    poor: 4000,
  },
  INP: {
    name: "Responsiveness",
    question: "How quickly does the page react to taps and clicks?",
    about:
      "Interaction to Next Paint (INP) is the delay between a tap or click and the screen visibly reacting. A high value makes the page feel frozen or broken.",
    good: 200,
    poor: 500,
  },
  CLS: {
    name: "Visual stability",
    question: "Does the layout jump around while loading?",
    about:
      "Cumulative Layout Shift (CLS) scores how much content moves unexpectedly, like text jumping down when an image or banner appears. It causes mis-taps and lost places.",
    good: 0.1,
    poor: 0.25,
  },
};

export const ORDER = ["LCP", "INP", "CLS"];

export const RATING = {
  good: { label: "Good", icon: "✓" },
  "needs-improvement": { label: "Needs work", icon: "!" },
  poor: { label: "Poor", icon: "✕" },
  unknown: { label: "No data", icon: "?" },
};
export const ratingOf = (r) => RATING[r] ?? RATING.unknown;

export const fmt = (metric, v) => {
  if (v == null) return "—";
  if (metric === "CLS") return v.toFixed(2);
  if (metric === "LCP") return `${(v / 1000).toFixed(1)} s`;
  return `${Math.round(v)} ms`;
};

export const sourceText = (source) =>
  source === "field"
    ? "Real visitors: Chrome users over the last 28 days (the score Google uses)"
    : "Test run: measured in Chrome on this machine, so it can differ from real visitors";

export const confidenceText = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

// The first sentence of a longer text, for the homepage.
export const firstSentence = (s = "") => {
  const t = s.replace(/^\s*(\d+[.)]|[-•])\s*/, "");
  const m = t.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : t).trim();
};

// Matched against each evidence line to explain the technical terms in it.
const GLOSSARY = [
  [/ttfb|time to first byte|server response/i, "Time to first byte is how long the server takes to start sending the page. Everything else waits for it."],
  [/load.?delay|discover|found late|preload/i, "Load delay is the gap before the browser even starts downloading the main image. A long gap usually means the browser found the image late."],
  [/load.?duration|download/i, "Load duration is how long the main image takes to download. Large files and slow networks make it longer."],
  [/render.?delay/i, "Render delay is time spent after the image arrived but before it was shown, often because scripts or styles were still busy."],
  [/render.?blocking|stylesheet|\.css/i, "A render-blocking file is a stylesheet or script the browser must finish before it can draw anything on screen."],
  [/lazy/i, "Lazy loading tells the browser to wait before fetching an image. It helps images further down the page, but delays the main one."],
  [/fetchpriority|priority/i, "Fetch priority tells the browser which downloads matter most. Marking the main image as high priority gets it on screen sooner."],
  [/shift|moved|jump/i, "A layout shift is content moving after it was already shown. The score grows with how much of the screen moved and how far."],
  [/width|height|dimension|unsized|aspect/i, "Images without a width and height leave no space reserved, so the content below jumps when they load."],
  [/font/i, "Web fonts can swap in late and change the size of text, which moves things around and can delay the first paint."],
  [/long.?task|main thread|blocked|busy/i, "A long task is JavaScript that keeps the browser busy for more than 50 ms. While it runs, the page can't respond to the visitor."],
  [/input.?delay/i, "Input delay is the wait before the page even starts handling a tap, because the browser was busy with something else."],
  [/processing/i, "Processing time is how long the page's own code takes to handle the tap or click."],
  [/presentation.?delay/i, "Presentation delay is the time to draw the updated screen after the code has finished."],
  [/handler|listener|click|tap/i, "An event handler is the code that runs when someone taps or clicks. Heavy work inside it makes the page feel slow."],
  [/crux|p75|75th|field|real.?user/i, "Field data comes from real Chrome users. \"p75\" means 3 out of 4 visits were this fast or faster."],
  [/third.?party|analytics|tag manager|ads?\b/i, "Third-party scripts come from other companies (ads, analytics, chat widgets) and compete with your own code for time."],
];

export const explain = (text) => GLOSSARY.filter(([re]) => re.test(text)).slice(0, 2).map(([, note]) => note);
