export class ApiError extends Error {
  name = 'ApiError';
  constructor(status, code, message, fields = []) {
    super(message);
    /** 0 when the server could not be reached at all. */
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** Calls the API. The browser adds the session cookie, which scripts cannot read. */
export async function request(
  path,
  { method = 'GET', query = {}, body, signal } = {},
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const isFile = body instanceof Blob;
  let res;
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
  if (res.status === 204) return { data: undefined, meta: undefined };

  const json = (await res.json().catch(() => null));
  if (res.ok && json) return json;
  // A proxy in front of a stopped API answers with a page instead of JSON.
  if (!json?.error) throw new ApiError(res.status, 'UNAVAILABLE', 'The server is not responding. Try again shortly.');
  const { code, message, details = [] } = json.error;
  throw new ApiError(res.status, code, message, details);
}

export const errorMessage = (err) => (err instanceof Error ? err.message : 'Something went wrong');
