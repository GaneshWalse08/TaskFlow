import type { JobType } from '@taskflow/shared';
import { z } from 'zod';

const fieldName = z.string().min(1).max(100);
const scalar = z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]);

const emailPayload = z.strictObject({
  to: z.email().max(254),
  subject: z.string().trim().min(1).max(200),
  body: z.string().min(1).max(20_000),
});

/** The PDF standard fonts cover Western European text only, so other scripts are refused up front. */
const pdfText = z.string().regex(/^[\t\n\r\x20-\x7e\xa0-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]*$/, 'PDF reports support Latin text only');

const pdfPayload = z.strictObject({
  title: pdfText.trim().min(1).max(200),
  sections: z
    .array(z.strictObject({ heading: pdfText.trim().min(1).max(200), body: pdfText.max(10_000) }))
    .min(1)
    .max(50),
});

const imagePayload = z.strictObject({
  fileId: z.uuid(),
  width: z.int().min(1).max(4000),
  height: z.int().min(1).max(4000).optional(),
  fit: z.enum(['cover', 'contain', 'inside']).default('inside'),
  format: z.enum(['png', 'jpeg', 'webp']).default('webp'),
});

const csvPayload = z
  .strictObject({
    csv: z.string().min(1).max(200_000).optional(),
    fileId: z.uuid().optional(),
    delimiter: z.enum([',', ';', '\t', '|']).default(','),
    /** Numeric columns to summarise (count, sum, min, max, average). */
    summarize: z.array(fieldName).max(20).default([]),
  })
  .refine((p) => (p.csv === undefined) !== (p.fileId === undefined), {
    error: 'Provide exactly one of csv or fileId',
    path: ['csv'],
  });

const transformPayload = z.strictObject({
  records: z.array(z.record(fieldName, scalar)).min(1).max(5000),
  operations: z
    .array(
      z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('pick'), fields: z.array(fieldName).min(1).max(50) }),
        z.strictObject({ op: z.literal('rename'), from: fieldName, to: fieldName }),
        z.strictObject({
          op: z.literal('filter'),
          field: fieldName,
          operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains']),
          value: scalar,
        }),
        z.strictObject({ op: z.literal('sort'), field: fieldName, direction: z.enum(['asc', 'desc']).default('asc') }),
      ]),
    )
    .min(1)
    .max(20),
});

/**
 * Early rejection of URLs that obviously target internal services. This is only
 * the first check: a public hostname can still resolve to a private address, so
 * the HTTP handler must also verify the resolved IP when it connects.
 */
export function publicUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Must be a valid URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Only http and https URLs are allowed';
  if (url.username || url.password) return 'URLs must not contain credentials';
  // The URL parser has already normalised forms such as 0x7f.1 to 127.0.0.1.
  const host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return 'Use a hostname, not an IP address';
  if (!host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    return 'Internal hostnames are not allowed';
  }
  return null;
}

const FORBIDDEN_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'host', 'connection', 'content-length',
  'transfer-encoding', 'upgrade', 'te', 'trailer', 'keep-alive', 'idempotency-key',
]);

const httpPayload = z
  .strictObject({
    url: z.string().max(2000).superRefine((value, ctx) => {
      const problem = publicUrlProblem(value);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
    headers: z
      .record(
        z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'Invalid header name'),
        z.string().max(1000).regex(/^[\t\x20-\x7e]*$/, 'Invalid header value'),
      )
      .refine((h) => Object.keys(h).length <= 20, 'At most 20 headers')
      .refine((h) => !Object.keys(h).some((name) => FORBIDDEN_HEADERS.has(name.toLowerCase())), {
        error: 'Credential and connection headers are not allowed, because payloads are stored unencrypted',
      })
      .default({}),
    body: z.string().max(50_000).optional(),
    /** Opt in to automatic retries for methods that may repeat a side effect. */
    retryUnsafe: z.boolean().default(false),
  })
  .refine((p) => p.body === undefined || !['GET', 'HEAD'].includes(p.method), {
    error: 'GET and HEAD requests cannot have a body',
    path: ['body'],
  });

const demoPayload = z.strictObject({
  durationMs: z.int().min(0).max(600_000).default(1000),
  /** Fail this many attempts before succeeding, to demonstrate retries. */
  failAttempts: z.int().min(0).max(10).default(0),
  /** Fail with a non-retryable error. */
  failPermanently: z.boolean().default(false),
});

export interface JobTypeDefinition {
  label: string;
  description: string;
  payloadSchema: z.ZodType<Record<string, unknown>>;
}

/**
 * Single source of truth for job types. The API validates with it and the worker
 * will attach an execution handler to each entry.
 */
export const JOB_TYPE_REGISTRY: Readonly<Record<JobType, JobTypeDefinition>> = {
  EMAIL_SIMULATION: {
    label: 'Email simulation',
    description: 'Records a simulated email delivery. No real email is sent.',
    payloadSchema: emailPayload,
  },
  PDF_REPORT: {
    label: 'PDF report',
    description: 'Generates a PDF from titled sections.',
    payloadSchema: pdfPayload,
  },
  IMAGE_RESIZE: {
    label: 'Image resize',
    description: 'Resizes an uploaded PNG, JPEG or WebP image.',
    payloadSchema: imagePayload,
  },
  CSV_PROCESSING: {
    label: 'CSV processing',
    description: 'Parses CSV text or an uploaded file and summarises numeric columns.',
    payloadSchema: csvPayload,
  },
  DATA_TRANSFORM: {
    label: 'Data transformation',
    description: 'Picks, renames, filters and sorts JSON records.',
    payloadSchema: transformPayload,
  },
  HTTP_REQUEST: {
    label: 'HTTP request',
    description: 'Calls a public HTTP or HTTPS endpoint.',
    payloadSchema: httpPayload,
  },
  DEMO_TASK: {
    label: 'Demonstration task',
    description: 'Runs for a set time and can fail on purpose, to demonstrate retries.',
    payloadSchema: demoPayload,
  },
};

export type EmailPayload = z.infer<typeof emailPayload>;
export type PdfPayload = z.infer<typeof pdfPayload>;
export type ImagePayload = z.infer<typeof imagePayload>;
export type CsvPayload = z.infer<typeof csvPayload>;
export type TransformPayload = z.infer<typeof transformPayload>;
export type HttpPayload = z.infer<typeof httpPayload>;
export type DemoPayload = z.infer<typeof demoPayload>;
