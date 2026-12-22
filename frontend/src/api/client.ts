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
/**
 * Refusals that concern the whole page and not only the request that got them: the server does not
 * know the session any more, or 2FA has become mandatory and the user does not have it yet.
 */
type Refusal = "not_authenticated" | "two_factor_required";
const refusalListeners = new Map<string, Set<() => void>>();
// Shared, because two answers at the same time would set two different tokens.
let tokenRequest: Promise<string> | null = null;

/** Calls the listener whenever the server refuses a request with this code. Returns how to stop. */
export function onRefusal(code: Refusal, listener: () => void): () => void {
  const listeners = refusalListeners.get(code) ?? new Set();
  refusalListeners.set(code, listeners.add(listener));
  return () => {
    listeners.delete(listener);
  };
}

interface Answer {
  status: number;
  body: unknown;
}

export async function request(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body: object = {},
): Promise<unknown> {
  if (method === "GET") return result(await send(method, path, body, null));
  const cookie = csrfToken();
  let answer = await send(method, path, body, cookie || (await serverToken()));
  // For a moment after an answer has set a new token, WebKit can still show the page the old one,
  // for example right after login. The server's copy does not depend on that. A refused request
  // did nothing on the server, so it is sent once more.
  if (cookie && answer.status === 403 && errorCode(answer) === "csrf_failed") {
    answer = await send(method, path, body, await serverToken());
  }
  return result(answer);
}

async function send(
  method: string,
  path: string,
  body: object,
  token: string | null,
): Promise<Answer> {
  const options: RequestInit = { method, signal: AbortSignal.timeout(timeout) };
  if (token !== null) {
    const headers: Record<string, string> = { "X-CSRFToken": token };
    // A proxy may drop the body of a DELETE request, so what it needs goes into the address.
    if (method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    options.headers = headers;
  }
  try {
    const response = await fetch(`/api/v1/${path}`, options);
    return { status: response.status, body: parse(await response.text()) };
  } catch {
    throw new ApiError("network");
  }
}

function result(answer: Answer): unknown {
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  const code = errorCode(answer);
  for (const listener of refusalListeners.get(code) ?? []) listener();
  throw new ApiError(code, answer.status, answer.body);
}

/**
 * The token in the answer of the server. WebKit can take a moment to show the page the cookie that
 * the same answer sets.
 */
function serverToken(): Promise<string> {
  tokenRequest ??= request("GET", "auth/csrf/")
    .then((body) => {
      const token = typeof body === "object" && body && "token" in body ? body.token : null;
      return typeof token === "string" ? token : csrfToken();
    })
    .finally(() => {
      tokenRequest = null;
    });
  return tokenRequest;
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

function errorCode({ status, body }: Answer): string {
  if (typeof body === "object" && body && "code" in body && typeof body.code === "string") {
    return body.code;
  }
  // Without a code, the answer is a page from Nginx: too many requests, or Django does not run.
  if (status === 429) return "too_many_requests";
  return status >= 502 && status <= 504 ? "network" : "unexpected";
}
