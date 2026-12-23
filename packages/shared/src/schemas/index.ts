// Zod schemas for every external input: scanner output, form submissions and
// route parameters. Imported from "zod/v4", which works with zod 4.x (and
// with the Zod 4 build bundled in zod 3.25).

import { z } from "zod/v4";

import {
  CATEGORIES,
  CONFIDENCES,
  EVIDENCE_KINDS,
  FINDING_STATUSES,
  MANUAL_FINDING_STATUSES,
  SEVERITIES,
  VERIFICATION_METHODS,
} from "../types/domain";
import { isHttpUrl } from "../utils/url";

const fitsJson = (maxChars: number) => (value: unknown) => {
  try {
    return JSON.stringify(value).length <= maxChars;
  } catch {
    return false;
  }
};

export const findingEvidenceSchema = z.object({
  kind: z.enum(EVIDENCE_KINDS),
  summary: z.string().min(1).max(1000),
  storagePath: z
    .string()
    .max(512)
    .regex(/^[a-zA-Z0-9/_.-]+$/)
    .optional(),
  redactedDetails: z
    .record(z.string(), z.unknown())
    .refine(fitsJson(16_000), "Evidence details are too large.")
    .optional(),
});

export const findingInputSchema = z.object({
  detector: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9:_-]+$/),
  category: z.enum(CATEGORIES),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(4000),
  severity: z.enum(SEVERITIES),
  confidence: z.enum(CONFIDENCES),
  url: z.string().max(2048).refine(isHttpUrl, "Must be an http(s) URL."),
  fingerprint: z.string().regex(/^[a-f0-9]{40}$/),
  reproductionSteps: z.array(z.string().min(1).max(500)).max(12),
  expected: z.string().max(1000).optional(),
  actual: z.string().max(1000).optional(),
  remediation: z.string().max(2000).optional(),
  evidence: z.array(findingEvidenceSchema).max(10),
  browser: z.string().max(60).optional(),
  viewport: z.string().max(60).optional(),
  metadata: z
    .record(z.string(), z.unknown())
    .refine(fitsJson(8_000), "Metadata is too large.")
    .optional(),
});

export const uuidSchema = z.uuid();

export const emailSchema = z.email("Enter a valid email address.").max(254);

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters.")
  .max(128, "Use at most 128 characters.");

export const signUpSchema = z.object({ email: emailSchema, password: passwordSchema });

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password.").max(128),
});

export const passwordResetRequestSchema = z.object({ email: emailSchema });

export const newPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    message: "The passwords don't match.",
    path: ["confirm"],
  });

export const websiteCreateSchema = z.object({
  url: z.string().trim().min(1, "Enter your website address.").max(2048),
  name: z.string().trim().max(80, "Use at most 80 characters.").optional(),
});

export const websiteSettingsSchema = z.object({
  websiteId: uuidSchema,
  name: z.string().trim().min(1, "Give the website a name.").max(80),
  respectRobots: z.boolean(),
  maxPages: z.coerce.number().int().min(1).max(100),
});

export const verificationMethodSchema = z.enum(VERIFICATION_METHODS);

export const findingStatusUpdateSchema = z.object({
  findingId: uuidSchema,
  status: z.enum(MANUAL_FINDING_STATUSES),
  note: z.string().trim().max(1000).optional(),
});

export const commentSchema = z.object({
  findingId: uuidSchema,
  body: z.string().trim().min(1, "Write a comment first.").max(4000),
});

export const findingFilterSchema = z.object({
  website: uuidSchema.optional(),
  severity: z.enum(SEVERITIES).optional(),
  status: z.enum([...FINDING_STATUSES, "active"] as const).optional(),
  confidence: z.enum(CONFIDENCES).optional(),
  category: z.enum(CATEGORIES).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
});

export const exportReportSchema = z.object({
  websiteId: uuidSchema,
  scanId: uuidSchema.optional(),
  title: z.string().trim().min(1, "Give the report a title.").max(120),
  includeResolved: z.boolean(),
});

export const disclosureDraftSchema = z.object({
  websiteId: uuidSchema,
  contactId: uuidSchema,
  findingIds: z.array(uuidSchema).min(1, "Select at least one finding.").max(50),
  title: z.string().trim().min(1).max(120),
});

export const disclosureUpdateSchema = z.object({
  reportId: uuidSchema,
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1, "The draft can't be empty.").max(20_000),
});

export const abuseReportSchema = z.object({
  email: z.union([emailSchema, z.literal("")]).optional(),
  targetUrl: z.string().trim().max(2048).optional(),
  description: z
    .string()
    .trim()
    .min(20, "Describe what happened in at least 20 characters.")
    .max(4000),
});

export type FindingInputParsed = z.infer<typeof findingInputSchema>;
export type FindingFilters = z.infer<typeof findingFilterSchema>;
