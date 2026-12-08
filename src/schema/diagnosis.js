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

// Above THRESHOLDS is "needs improvement"; above POOR is "poor" (Google's Core Web Vitals bands).
export const POOR = { LCP: 4000, INP: 500, CLS: 0.25 };

export function rate(metric, value) {
  if (value == null) return "unknown";
  if (value <= THRESHOLDS[metric]) return "good";
  return value <= POOR[metric] ? "needs-improvement" : "poor";
}

// The numbers are decided by code: field p75 if CrUX has it, else the lab value.
export function measured(metric, fieldValue, labValue) {
  const fromField = fieldValue != null;
  const value = fromField ? fieldValue : (labValue ?? null);
  return { metric, value, source: fromField ? "field" : "lab", threshold: THRESHOLDS[metric], rating: rate(metric, value) };
}

// What a specialist writes. Everything else in MetricDiagnosis comes from measured().
export const SpecialistAnswer = MetricDiagnosis.pick({ rootCause: true, evidence: true, fix: true, confidence: true });