import { z } from "zod";

// The Agentic Fitment report. Like the Core Web Vitals report, it must parse before the UI shows it.
const Check = z.object({
  category: z.string(),
  id: z.string(),
  weight: z.number(),
  status: z.enum(["pass", "warn", "fail", "info"]),
  title: z.string(),
  finding: z.string(),
  why: z.string(),
  fix: z.string(),
  snippet: z.string().optional(),
  impact: z.number(),
});

export const AgenticReport = z.object({
  kind: z.literal("agentic"),
  url: z.string().url(),
  finalUrl: z.string(),
  generatedAt: z.string(),
  score: z.number().min(0).max(100).nullable(),
  grade: z.string(),
  categories: z.array(z.object({
    id: z.string(), name: z.string(), question: z.string(), weight: z.number(),
    score: z.number().nullable(), checks: z.array(Check),
  })),
  bots: z.array(z.object({
    token: z.string(), owner: z.string(), purpose: z.enum(["user", "search", "training"]),
    robots: z.enum(["allowed", "blocked"]), robotsRule: z.string().nullable(),
    live: z.object({ status: z.number(), outcome: z.enum(["ok", "blocked", "challenge", "paywall", "error"]), detail: z.string() }).nullable(),
  })),
  tax: z.object({
    htmlBytes: z.number(), htmlTokens: z.number(), textTokens: z.number(), renderedTextTokens: z.number().nullable(),
    ttfbMs: z.number().nullable(), redirects: z.number(), requests: z.number().nullable(), transferBytes: z.number().nullable(),
    noJsShare: z.number().nullable(), markdownAvailable: z.boolean(),
  }),
});
