import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRefusal, request } from "./client";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(() => Promise.resolve(answer({})));
  document.cookie = "csrftoken=first";
});

afterEach(() => {
  fetchMock.mockReset();
  document.cookie = "csrftoken=; max-age=0";
});

function answer(body: unknown, status = 200): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

function sentTokens(): unknown[] {
  return fetchMock.mock.calls.map(([, options]) => new Headers(options?.headers).get("X-CSRFToken"));
}

it("sends the CSRF token as it is at that moment, because login changes it", async () => {
  await request("POST", "auth/login/", { email: "ayse@example.com" });
  document.cookie = "csrftoken=second";
  await request("POST", "auth/logout/");
  expect(sentTokens()).toEqual(["first", "second"]);
  expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/login/");
  expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"email":"ayse@example.com"}');
});

it("asks for a CSRF token first if there is none", async () => {
  document.cookie = "csrftoken=; max-age=0";
  fetchMock.mockImplementationOnce(() => {
    document.cookie = "csrftoken=new";
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  await request("POST", "auth/prelogin/");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/auth/csrf/",
    "/api/v1/auth/prelogin/",
  ]);
  expect(sentTokens()).toEqual([null, "new"]);
});

it("asks for a single CSRF token if two requests start at the same time", async () => {
  document.cookie = "csrftoken=; max-age=0";
  let tokens = 0;
  fetchMock.mockImplementation(async (url) => {
    // The cookie arrives with the answer, after both requests have looked for it.
    await Promise.resolve();
    if (url === "/api/v1/auth/csrf/") document.cookie = `csrftoken=${String(++tokens)}`;
    return answer({});
  });
  await Promise.all([request("POST", "auth/invite/"), request("POST", "auth/prelogin/")]);
  expect(sentTokens()).toEqual([null, "1", "1"]);

  // The browser deleted the cookie, for example because the user cleared the site data.
  document.cookie = "csrftoken=; max-age=0";
  await request("POST", "auth/login/");
  expect(sentTokens().slice(3)).toEqual([null, "2"]);
});

it("takes the token from the answer, while WebKit does not show the page the new cookie yet", async () => {
  document.cookie = "csrftoken=; max-age=0";
  fetchMock.mockImplementation((url) =>
    Promise.resolve(answer(url === "/api/v1/auth/csrf/" ? { token: "from-answer" } : {})),
  );
  await request("POST", "auth/prelogin/");
  expect(sentTokens()).toEqual([null, "from-answer"]);
});

describe("when the server refuses the token of the cookie", () => {
  const refused = () => answer({ code: "csrf_failed" }, 403);

  it("does not send the request a third time", async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(url === "/api/v1/auth/csrf/" ? answer({ token: "current" }) : refused()),
    );
    await expect(request("POST", "auth/login/")).rejects.toMatchObject({ code: "csrf_failed" });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/auth/login/",
      "/api/v1/auth/csrf/",
      "/api/v1/auth/login/",
    ]);
  });

  it("does not send it again if the token came from the server", async () => {
    document.cookie = "csrftoken=; max-age=0";
    fetchMock.mockImplementation((url) =>
      Promise.resolve(url === "/api/v1/auth/csrf/" ? answer({ token: "current" }) : refused()),
    );
    await expect(request("POST", "auth/login/")).rejects.toMatchObject({ code: "csrf_failed" });
    expect(sentTokens()).toEqual([null, "current"]);
  });

  it("does not send it again for another refusal", async () => {
    fetchMock.mockResolvedValue(answer({ code: "permission_denied" }, 403));
    await expect(request("POST", "account/2fa/")).rejects.toMatchObject({
      code: "permission_denied",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("sends it once more with the token of the server", async () => {
    // WebKit can still show the page the token from before the login.
    fetchMock
      .mockResolvedValueOnce(refused())
      .mockResolvedValueOnce(answer({ token: "current" }))
      .mockResolvedValueOnce(answer({ two_factor: true }));
    await expect(request("POST", "auth/login/", { email: "ayse@example.com" })).resolves.toEqual({
      two_factor: true,
    });
    expect(sentTokens()).toEqual(["first", null, "current"]);
    expect(fetchMock.mock.calls[2]?.[1]?.body).toBe('{"email":"ayse@example.com"}');
  });
});

it.each([
  ["a code from the server", answer({ code: "invite_invalid" }, 400), "invite_invalid"],
  ["the lockout", answer({ code: "locked_out" }, 429), "locked_out"],
  ["the limit of Nginx", answer("<html>429</html>", 429), "too_many_requests"],
  ["Django not running", answer("<html>502</html>", 502), "network"],
  ["a crash", answer("<html>500</html>", 500), "unexpected"],
  ["an unknown JSON", answer({ detail: "?" }, 400), "unexpected"],
])("explains %s", async (_name, response, code) => {
  fetchMock.mockResolvedValue(response);
  await expect(request("GET", "account/")).rejects.toMatchObject({ code, status: response.status });
});

it("keeps the whole answer of an error, a conflict carries the current item", async () => {
  const conflict = { code: "conflict", item: { id: "1", revision: 3 } };
  fetchMock.mockResolvedValue(answer(conflict, 409));
  await expect(request("PUT", "vaults/1/items/1/", {})).rejects.toMatchObject({
    code: "conflict",
    status: 409,
    answer: conflict,
  });
});

it("sends a DELETE request with the token and without a body", async () => {
  await request("DELETE", "vaults/1/items/1/?revision=3");
  const [url, options] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe("/api/v1/vaults/1/items/1/?revision=3");
  expect(options?.body).toBeUndefined();
  expect(sentTokens()).toEqual(["first"]);
});

it("explains that there was no answer", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  await expect(request("GET", "account/")).rejects.toMatchObject({ code: "network", status: 0 });
});

it("tells when 2FA has become mandatory", async () => {
  const [ended, required] = [vi.fn(), vi.fn()];
  const stops = [
    onRefusal("not_authenticated", ended),
    onRefusal("two_factor_required", required),
  ];
  fetchMock.mockImplementation(() => Promise.resolve(answer({ code: "two_factor_required" }, 403)));
  await expect(request("GET", "vaults/")).rejects.toThrow("two_factor_required");
  expect(required).toHaveBeenCalledOnce();
  expect(ended).not.toHaveBeenCalled();
  for (const stop of stops) stop();
});

it("tells when the session has ended", async () => {
  const ended = vi.fn();
  const stop = onRefusal("not_authenticated", ended);
  fetchMock.mockImplementation(() => Promise.resolve(answer({ code: "permission_denied" }, 403)));
  await expect(request("GET", "account/")).rejects.toThrow();
  expect(ended).not.toHaveBeenCalled();

  fetchMock.mockImplementation(() => Promise.resolve(answer({ code: "not_authenticated" }, 401)));
  await expect(request("GET", "account/")).rejects.toThrow();
  expect(ended).toHaveBeenCalledOnce();

  stop();
  await expect(request("GET", "account/")).rejects.toThrow();
  expect(ended).toHaveBeenCalledOnce();
});
