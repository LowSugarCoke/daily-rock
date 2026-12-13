// One place that turns a failed HTTP response into an Error, so every client
// reports failures the same way.

// The header the API uses to name the few refusals a client reacts to, next to
// the plain-string message in the body.
export const ERROR_CODE_HEADER = "x-error-code";

export class ApiError extends Error {
  readonly status: number;
  // The API's machine-readable error code, when it sent one.
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

// Cloudflare Access answers a request without a valid session with a redirect
// to its login page on another origin. fetch() cannot follow that (no CORS
// there) and fails with the same TypeError as a dead network, so the failure
// is told apart by probing (see apiFetch).
export const SESSION_EXPIRED_MESSAGE =
  "Your sign-in has expired. Reload the page to sign in again.";

export class SessionExpiredError extends Error {
  constructor() {
    super(SESSION_EXPIRED_MESSAGE);
    this.name = "SessionExpiredError";
  }
}

interface ApiFetchOptions {
  // Use the API's own message (JSON string, JSON object or plain text) for
  // the Error. Without it the Error is just "HTTP error! status: N", which
  // suits read-only calls whose failures say nothing a person can act on.
  serverMessage?: boolean;
}

// The API's error body is JSON (usually a plain string) or text.
async function serverMessage(response: Response): Promise<string> {
  const body =
    (await response
      .clone()
      .json()
      .catch(() => null)) || (await response.text().catch(() => null));
  if (typeof body === "string") return body;
  return body ? JSON.stringify(body) : "";
}

// True when a failed fetch() was an Access login redirect rather than a
// network problem: online, and a same-origin probe is redirected (a manual
// redirect shows up as an "opaqueredirect" response). Offline keeps the
// original error, and so does a probe that fails or is answered normally.
async function sessionHasExpired(err: unknown): Promise<boolean> {
  if (!(err instanceof TypeError) || navigator.onLine === false) return false;
  try {
    const probe = await fetch("/api/health", { redirect: "manual" });
    return probe.type === "opaqueredirect";
  } catch {
    return false;
  }
}

// fetch() that rejects with an ApiError for any non-OK response.
export async function apiFetch(
  url: string,
  init?: RequestInit,
  { serverMessage: useServerMessage = false }: ApiFetchOptions = {}
): Promise<Response> {
  let response: Response;
  try {
    response = init ? await fetch(url, init) : await fetch(url);
  } catch (err) {
    if (await sessionHasExpired(err)) throw new SessionExpiredError();
    throw err;
  }
  if (response.ok) return response;

  const message = useServerMessage
    ? (await serverMessage(response)) || response.statusText
    : "";
  throw new ApiError(
    message || `HTTP error! status: ${response.status}`,
    response.status,
    response.headers?.get(ERROR_CODE_HEADER) ?? null
  );
}
