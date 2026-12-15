import { QUEUE_NAMES } from '@taskflow/queue';
import {
  changePasswordSchema, createJobSchema, createScheduleSchema, listJobsSchema, loginSchema, previewScheduleSchema,
  registerSchema, updateJobSchema, updateProfileSchema, updateScheduleSchema,
} from '@taskflow/validation';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { jobAnalyticsSchema, periodSchema } from '../analytics/analytics.routes.ts';
import { SESSION_COOKIE } from '../auth/session.ts';
import { listErrorsSchema } from '../errors/errors.routes.ts';
import { listExecutionsSchema } from '../executions/executions.routes.ts';
import { UPLOAD_TYPES } from '../files/files.service.ts';
import { inspectQueueSchema } from '../queues/queues.routes.ts';

// Request schemas come from the validators themselves, so the docs cannot drift from them.
const toSchema = (schema: z.ZodType): Record<string, unknown> => {
  const jsonSchema: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) };
  delete jsonSchema.$schema;
  return jsonSchema;
};

interface Operation {
  tag: string;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  upload?: boolean;
  public?: boolean;
  ok: number;
  errors?: number[];
}

const ERRORS: Record<number, string> = {
  400: 'Invalid input',
  401: 'Not signed in',
  403: 'Administrators only',
  404: 'Not found, or owned by another user',
  409: 'Conflicts with the current state',
  413: 'Too large, or storage limit reached',
  415: 'Unsupported file type',
  429: 'Too many requests',
  503: 'A dependency is down, or the system is full',
};

const operations: Record<string, Operation> = {
  'get /health/live': { tag: 'Health', summary: 'Process liveness', public: true, ok: 200 },
  'get /health/ready': { tag: 'Health', summary: 'PostgreSQL and Redis status', public: true, ok: 200, errors: [503] },
  'post /api/auth/register': { tag: 'Auth', summary: 'Create an account and sign in', body: registerSchema, public: true, ok: 201, errors: [400, 409] },
  'post /api/auth/login': { tag: 'Auth', summary: 'Sign in', body: loginSchema, public: true, ok: 200, errors: [400, 401] },
  'post /api/auth/logout': { tag: 'Auth', summary: 'Clear the session cookie', public: true, ok: 204 },
  'get /api/auth/me': { tag: 'Auth', summary: 'Current user', ok: 200 },
  'patch /api/auth/me': { tag: 'Auth', summary: 'Update profile and job defaults', body: updateProfileSchema, ok: 200, errors: [400] },
  'post /api/auth/change-password': { tag: 'Auth', summary: 'Change password and end other sessions', body: changePasswordSchema, ok: 200, errors: [400] },
  'get /api/system': { tag: 'System', summary: 'Name of this installation', ok: 200 },
  'get /api/job-types': { tag: 'Jobs', summary: 'Job types and their payload schemas', ok: 200 },
  'post /api/jobs': { tag: 'Jobs', summary: 'Create a job (200 when an idempotency key is replayed)', body: createJobSchema, ok: 201, errors: [400, 409, 503] },
  'get /api/jobs': { tag: 'Jobs', summary: 'List, search and filter jobs', query: listJobsSchema, ok: 200, errors: [400] },
  'get /api/jobs/{id}': { tag: 'Jobs', summary: 'Job details', ok: 200, errors: [404] },
  'patch /api/jobs/{id}': { tag: 'Jobs', summary: 'Edit a job that is not ready to run yet', body: updateJobSchema, ok: 200, errors: [400, 404, 409] },
  'delete /api/jobs/{id}': { tag: 'Jobs', summary: 'Archive a finished job', ok: 204, errors: [404, 409] },
  'post /api/jobs/{id}/cancel': { tag: 'Jobs', summary: 'Cancel a job that is not running', ok: 200, errors: [404, 409] },
  'post /api/jobs/{id}/retry': { tag: 'Jobs', summary: 'Run a failed or timed out job again', ok: 200, errors: [404, 409, 503] },
  'post /api/schedules': { tag: 'Schedules', summary: 'Create a recurring schedule', body: createScheduleSchema, ok: 201, errors: [400] },
  'get /api/schedules': { tag: 'Schedules', summary: 'All your schedules, each with its latest job', ok: 200 },
  'get /api/schedules/preview': { tag: 'Schedules', summary: 'Next five run times of a cron expression', query: previewScheduleSchema, ok: 200, errors: [400] },
  'get /api/schedules/{id}': { tag: 'Schedules', summary: 'Schedule details and next five run times', ok: 200, errors: [404] },
  'patch /api/schedules/{id}': { tag: 'Schedules', summary: 'Change future runs', body: updateScheduleSchema, ok: 200, errors: [400, 404, 409] },
  'delete /api/schedules/{id}': { tag: 'Schedules', summary: 'Delete a schedule and keep its jobs', ok: 204, errors: [404] },
  'post /api/schedules/{id}/pause': { tag: 'Schedules', summary: 'Stop creating jobs', ok: 200, errors: [404, 409] },
  'post /api/schedules/{id}/resume': { tag: 'Schedules', summary: 'Continue from the next run', ok: 200, errors: [404, 409] },
  'get /api/analytics/overview': { tag: 'Analytics', summary: 'Your job counts and the last 24 hours', ok: 200 },
  'get /api/analytics/jobs': { tag: 'Analytics', summary: 'Your executions over time, by type and by failure', query: jobAnalyticsSchema, ok: 200, errors: [400] },
  'get /api/analytics/performance': { tag: 'Analytics', summary: 'Throughput, waiting time and queue backlog of the platform', query: periodSchema, ok: 200, errors: [400] },
  'get /api/analytics/workers': { tag: 'Analytics', summary: 'Worker utilization over time and per worker', query: periodSchema, ok: 200, errors: [400] },
  'get /api/errors': { tag: 'Errors', summary: 'Unexpected errors, grouped (administrators)', query: listErrorsSchema, ok: 200, errors: [400, 403] },
  'post /api/errors/{fingerprint}/resolve': { tag: 'Errors', summary: 'Mark an error as resolved (administrators)', ok: 200, errors: [400, 403, 404] },
  'get /api/jobs/{id}/executions': { tag: 'Executions', summary: 'Every attempt for one job', ok: 200, errors: [404] },
  'get /api/executions': { tag: 'Executions', summary: 'Search execution history', query: listExecutionsSchema, ok: 200, errors: [400] },
  'get /api/executions/{id}/logs': { tag: 'Executions', summary: 'Log lines of one attempt', ok: 200, errors: [404] },
  'get /api/workers': { tag: 'Workers', summary: 'Workers seen in the last 24 hours', ok: 200 },
  'get /api/workers/health': { tag: 'Workers', summary: 'Available workers and capacity', ok: 200 },
  'get /api/workers/{id}': { tag: 'Workers', summary: 'One worker', ok: 200, errors: [404] },
  'post /api/files': { tag: 'Files', summary: 'Upload an image or CSV as the raw request body', upload: true, ok: 201, errors: [400, 413, 415] },
  'get /api/artifacts/{id}': { tag: 'Files', summary: 'Download a file', ok: 200, errors: [404] },
  'delete /api/artifacts/{id}': { tag: 'Files', summary: 'Delete a file', ok: 204, errors: [404, 409] },
  'get /api/queues': { tag: 'Queues', summary: 'Live counts for every queue', ok: 200, errors: [503] },
  'get /api/queues/{name}/stats': { tag: 'Queues', summary: 'Live counts for one queue', ok: 200, errors: [404, 503] },
  'get /api/queues/{name}/jobs': { tag: 'Queues', summary: 'Entries in one queue state (administrators)', query: inspectQueueSchema, ok: 200, errors: [400, 403, 404, 503] },
};

function queryParameters(schema: z.ZodType) {
  const { properties = {}, required = [] } = toSchema(schema) as { properties?: object; required?: string[] };
  return Object.entries(properties).map(([name, value]) => ({ name, in: 'query', required: required.includes(name), schema: value }));
}

function buildPaths() {
  const errorContent = { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } };
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [key, op] of Object.entries(operations)) {
    const [method, path] = key.split(' ') as [string, string];
    const isApi = path.startsWith('/api');
    const errors = [...(op.errors ?? []), ...(op.public ? [] : [401]), ...(isApi ? [429] : [])];
    const parameters = [
      ...(path.includes('{id}') ? [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }] : []),
      ...(path.includes('{fingerprint}') ? [{ name: 'fingerprint', in: 'path', required: true, schema: { type: 'string' } }] : []),
      ...(path.includes('{name}') ? [{ name: 'name', in: 'path', required: true, schema: { type: 'string', enum: QUEUE_NAMES } }] : []),
      ...(op.query ? queryParameters(op.query) : []),
      ...(op.upload ? [{ name: 'name', in: 'query', required: true, schema: { type: 'string' }, description: 'File name' }] : []),
    ];
    const content = op.body
      ? { 'application/json': { schema: toSchema(op.body) } }
      : op.upload
        ? Object.fromEntries(UPLOAD_TYPES.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]))
        : undefined;
    (paths[path] ??= {})[method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(op.public ? { security: [] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(content ? { requestBody: { required: true, content } } : {}),
      responses: {
        [op.ok]: { description: 'Success' },
        ...Object.fromEntries(
          errors.map((status) => [status, { description: ERRORS[status], ...(isApi ? { content: errorContent } : {}) }]),
        ),
      },
    };
  }
  return paths;
}

export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'TaskFlow API', version: '0.1.0' },
  servers: [{ url: '/' }],
  security: [{ session: [] }],
  paths: buildPaths(),
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'requestId'],
            properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } },
          },
        },
      },
    },
  },
};

export function docsRoutes(): Router {
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  router.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  return router;
}
