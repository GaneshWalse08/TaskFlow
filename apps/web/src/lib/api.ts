export interface FieldProblem {
  path: string;
  message: string;
}

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    /** 0 when the server could not be reached at all. */
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: FieldProblem[] = [],
  ) {
    super(message);
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  query?: Query;
  /** A File is sent as it is. Anything else is sent as JSON. */
  body?: unknown;
  signal?: AbortSignal;
}

export interface Envelope<T, M = unknown> {
  data: T;
  meta: M;
}

interface ErrorBody {
  error?: { code: string; message: string; details?: FieldProblem[] };
}

/** Calls the API. The browser adds the session cookie, which scripts cannot read. */
export async function request<T, M = unknown>(
  path: string,
  { method = 'GET', query = {}, body, signal }: RequestOptions = {},
): Promise<Envelope<T, M>> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const isFile = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(`/api${path}${params.size > 0 ? `?${params}` : ''}`, {
      method,
      signal,
      headers: body === undefined ? {} : { 'Content-Type': isFile ? body.type : 'application/json' },
      body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, 'UNREACHABLE', 'The server could not be reached. Check your connection.');
  }
  if (res.status === 204) return { data: undefined as T, meta: undefined as M };

  const json = (await res.json().catch(() => null)) as (Envelope<T, M> & ErrorBody) | null;
  if (res.ok && json) return json;
  // A proxy in front of a stopped API answers with a page instead of JSON.
  if (!json?.error) throw new ApiError(res.status, 'UNAVAILABLE', 'The server is not responding. Try again shortly.');
  const { code, message, details = [] } = json.error;
  throw new ApiError(res.status, code, message, details);
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong');
