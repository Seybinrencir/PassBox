import { expect, test } from "@playwright/test";

test("the browser refuses text that would become HTML or code", async ({ page }) => {
  const answer = await page.goto("/login");
  const policy = await answer?.headerValue("content-security-policy");
  // scripts/smoke_test.py makes sure that a real installation has one.
  test.skip(!policy, "only Nginx sends the CSP");

  const attempts = await page.evaluate(async () => {
    // The browser lifts the ban on eval() for code that comes from Playwright, until it first waits.
    await new Promise((resolve) => setTimeout(resolve));
    const refused = (attempt: () => unknown): boolean => {
      try {
        attempt();
        return false;
      } catch {
        return true;
      }
    };
    const script = document.createElement("script");
    const run = globalThis["eval" as keyof typeof globalThis] as (code: string) => unknown;
    return {
      html: refused(() => (document.createElement("div").innerHTML = "<b>text</b>")),
      code: refused(() => run("1 + 1")),
      "text of a script": refused(() => (script.text = "1 + 1")),
      "address of a script": refused(() => (script.src = "/assets/other.js")),
      "address of a worker": refused(() => new Worker("/assets/other.js")),
      "worker of another site": refused(() => new Worker("https://example.com/kdf.worker-1.js")),
    };
  });
  expect(Object.entries(attempts).filter(([, refused]) => !refused)).toEqual([]);
});
