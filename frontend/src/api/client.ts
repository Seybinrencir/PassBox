/** A failure that the interface can explain. The code comes from the server or from this file. */
export class ApiError extends Error {
  readonly code: string;
  /** 0 if there was no answer. */
  readonly status: number;
  /** The whole answer, for errors that carry more than a code, such as a conflict. */
  readonly answer: unknown;

  constructor(code: string, status = 0, answer: unknown = null) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.answer = answer;
  }
}

const timeout = 20_000;
const sessionEndListeners = new Set<() => void>();
// Shared, because two answers at the same time would set two different tokens.
let tokenRequest: Promise<unknown> | null = null;

/** Calls the listener when the server does not know the session any more. Returns how to stop. */
export function onSessionEnd(listener: () => void): () => void {
  sessionEndListeners.add(listener);
  return () => {
    sessionEndListeners.delete(listener);
  };
}

export async function request(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body: object = {},
): Promise<unknown> {
  const options: RequestInit = { method, signal: AbortSignal.timeout(timeout) };
  if (method !== "GET") {
    if (!csrfToken()) {
      tokenRequest ??= request("GET", "auth/csrf/").finally(() => {
        tokenRequest = null;
      });
      await tokenRequest;
    }
    const headers: Record<string, string> = { "X-CSRFToken": csrfToken() };
    // A proxy may drop the body of a DELETE request, so what it needs goes into the address.
    if (method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    options.headers = headers;
  }

  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api/v1/${path}`, options);
    text = await response.text();
  } catch {
    throw new ApiError("network");
  }
  const answer = parse(text);
  if (response.ok) return answer;

  const code = errorCode(answer, response.status);
  if (code === "not_authenticated") for (const listener of sessionEndListeners) listener();
  throw new ApiError(code, response.status, answer);
}

/** Read again for every request, because the server changes the token at login. */
function csrfToken(): string {
  // Over HTTPS the name has a prefix that ties the cookie to this address.
  const start = location.protocol === "https:" ? "__Host-csrftoken=" : "csrftoken=";
  const cookie = document.cookie.split("; ").find((item) => item.startsWith(start));
  return cookie?.slice(start.length) ?? "";
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorCode(answer: unknown, status: number): string {
  if (typeof answer === "object" && answer && "code" in answer && typeof answer.code === "string") {
    return answer.code;
  }
  // Without a code, the answer is a page from Nginx: too many requests, or Django does not run.
  if (status === 429) return "too_many_requests";
  return status >= 502 && status <= 504 ? "network" : "unexpected";
}
