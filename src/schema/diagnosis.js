import { z } from "zod";

export const THRESHOLDS = { LCP: 2500, INP: 200, CLS: 0.1 };

export const DiagnosisInput = z.object({
  url: z.string().url(),
  device: z.enum(["mobile", "desktop"]),
});

export const MetricDiagnosis = z.object({
  metric: z.enum(["LCP", "INP", "CLS"]),
  value: z.number().nullable(),        // ms for LCP/INP, unitless for CLS
  source: z.enum(["lab", "field"]),
  threshold: z.number(),
  rating: z.enum(["good", "needs-improvement", "poor", "unknown"]),
  rootCause: z.string(),
  evidence: z.array(z.string()).min(1),
  fix: z.string(),
  confidence: z.enum(["low", "medium", "high"]),
});

export const DiagnosisReport = z.object({
  url: z.string().url(),
  device: z.enum(["mobile", "desktop"]),
  generatedAt: z.string().datetime(),
  metrics: z.array(MetricDiagnosis).length(3),
});