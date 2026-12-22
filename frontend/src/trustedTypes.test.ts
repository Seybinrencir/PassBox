import { expect, it, vi } from "vitest";

type Rules = Record<string, (value: string) => string | null>;

async function policy(): Promise<Rules> {
  const createPolicy = vi.fn<(name: string, rules: Rules) => void>();
  vi.stubGlobal("trustedTypes", { createPolicy });
  vi.resetModules();
  await import("./trustedTypes");
  expect(createPolicy).toHaveBeenCalledOnce();
  const [name, rules] = createPolicy.mock.calls[0] ?? [];
  // The name that the CSP allows.
  expect(name).toBe("default");
  return rules ?? {};
}

it.each([
  "https://evil.example/assets/kdf.worker-CSG0Np7k.js",
  "//evil.example/assets/kdf.worker-CSG0Np7k.js",
  "data:text/javascript,alert(1)",
  "blob:http://localhost:3000/b5c1f0a2",
  "javascript:alert(1)",
  "/assets/index-CSG0Np7k.js",
  "/assets/../api/v1/kdf.worker-CSG0Np7k.js",
  "/api/v1/assets/kdf.worker-CSG0Np7k.js",
  "",
])("does not let the address %j become code", async (address) => {
  expect((await policy()).createScriptURL?.(address)).toBeNull();
});

it("lets PassBox's own workers through", async () => {
  const { createScriptURL } = await policy();
  for (const file of ["kdf.worker-CSG0Np7k.js", "strength.worker-C_sU-lIi.js"]) {
    const address = `${location.origin}/assets/${file}`;
    expect(createScriptURL?.(address)).toBe(address);
  }
});

it("has no rule for HTML and for code, so the browser refuses both", async () => {
  expect(Object.keys(await policy())).toEqual(["createScriptURL"]);
});

it("does nothing in a browser without Trusted Types", async () => {
  vi.stubGlobal("trustedTypes", undefined);
  vi.resetModules();
  await expect(import("./trustedTypes")).resolves.toBeDefined();
});
