// One place that turns a failed HTTP response into an Error, so every client
// reports failures the same way.

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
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
  const source =
    typeof response.clone === "function" ? response.clone() : response;
  const body =
    (await source.json().catch(() => null)) ||
    (await response.text().catch(() => null));
  if (typeof body === "string") return body;
  return body ? JSON.stringify(body) : "";
}

// fetch() that rejects with an ApiError for any non-OK response.
export async function apiFetch(
  url: string,
  init?: RequestInit,
  { serverMessage: useServerMessage = false }: ApiFetchOptions = {}
): Promise<Response> {
  const response = init ? await fetch(url, init) : await fetch(url);
  if (response.ok) return response;

  const message = useServerMessage
    ? (await serverMessage(response)) || response.statusText
    : "";
  throw new ApiError(
    message || `HTTP error! status: ${response.status}`,
    response.status
  );
}
