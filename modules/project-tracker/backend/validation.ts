// Zod schemas for project-tracker write APIs (server-side only).
import { z } from "zod";
import {
  CAPACITY_SCOPE_KINDS,
  SLUG_PATTERN,
  TRACKER_REGIONS,
  TRACKER_STAGES,
  TRACKER_TECH_CATEGORIES,
  isRealIsoDate,
  isSafeHttpUrl,
  normalizeSlug,
} from "../shared.ts";

const optionalNullableText = (max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        return trimmed === "" ? null : trimmed;
      }
      return val;
    },
    z.string().max(max).nullable(),
  );

const optionalNullableNumber = (max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null || val === "") return null;
      if (typeof val === "string") {
        const parsed = Number(val.trim());
        return Number.isFinite(parsed) ? parsed : val;
      }
      return val;
    },
    z.number().finite().positive().max(max).nullable(),
  );

const isoDateString = z
  .string()
  .trim()
  .refine(isRealIsoDate, "Must be a valid calendar date in YYYY-MM-DD format");

export const trackerEvidenceSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  source: z.string().trim().min(1).max(120),
  url: z.string().trim().max(2000).refine(isSafeHttpUrl, "Evidence URL must be a valid http(s) URL"),
  publishedAt: z
    .preprocess(
      (val) => (val === "" || val === undefined ? null : typeof val === "string" ? val.trim() : val),
      z.string().refine(isRealIsoDate, "publishedAt must be YYYY-MM-DD").nullable(),
    )
    .optional(),
});

export const trackerProjectCreateSchema = z.strictObject({
  slug: z
    .string()
    .trim()
    .transform(normalizeSlug)
    .refine((s) => SLUG_PATTERN.test(s), "Slug must be 2–96 lowercase letters, digits, or hyphens"),
  name: z.string().trim().min(2).max(200),
  region: z.enum(TRACKER_REGIONS),
  country: z.string().trim().min(1).max(80),
  ownerDeveloper: optionalNullableText(300).default(null),
  procurerRegulator: optionalNullableText(200).default(null),
  stage: z.enum(TRACKER_STAGES),
  techCategory: z.enum(TRACKER_TECH_CATEGORIES),
  technology: z.string().trim().min(1).max(240),
  powerMw: optionalNullableNumber(1_000_000).default(null),
  energyMwh: optionalNullableNumber(10_000_000).default(null),
  durationHours: optionalNullableNumber(500).default(null),
  scopeKind: z.enum(CAPACITY_SCOPE_KINDS).default("project_total"),
  capacityScope: z.string().trim().min(2).max(400),
  capacityConfirmed: z.boolean().default(false),
  nextMilestone: optionalNullableText(300).default(null),
  evidence: z.array(trackerEvidenceSchema).min(1, "At least one public evidence source is required").max(30),
  verifiedAt: isoDateString,
  notes: optionalNullableText(1000).default(null),
  mergeIfExists: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});

export const trackerProjectPatchSchema = z.strictObject({
  name: z.string().trim().min(2).max(200).optional(),
  region: z.enum(TRACKER_REGIONS).optional(),
  country: z.string().trim().min(1).max(80).optional(),
  ownerDeveloper: optionalNullableText(300).optional(),
  procurerRegulator: optionalNullableText(200).optional(),
  stage: z.enum(TRACKER_STAGES).optional(),
  techCategory: z.enum(TRACKER_TECH_CATEGORIES).optional(),
  technology: z.string().trim().min(1).max(240).optional(),
  powerMw: optionalNullableNumber(1_000_000).optional(),
  energyMwh: optionalNullableNumber(10_000_000).optional(),
  durationHours: optionalNullableNumber(500).optional(),
  scopeKind: z.enum(CAPACITY_SCOPE_KINDS).optional(),
  capacityScope: z.string().trim().min(2).max(400).optional(),
  capacityConfirmed: z.boolean().optional(),
  nextMilestone: optionalNullableText(300).optional(),
  evidence: z.array(trackerEvidenceSchema).min(1).max(30).optional(),
  appendEvidence: z.array(trackerEvidenceSchema).min(1).max(10).optional(),
  verifiedAt: isoDateString.optional(),
  notes: optionalNullableText(1000).optional(),
  reason: z.string().trim().max(300).optional(),
});

export type TrackerProjectCreatePayload = z.infer<typeof trackerProjectCreateSchema>;
export type TrackerProjectPatchPayload = z.infer<typeof trackerProjectPatchSchema>;
