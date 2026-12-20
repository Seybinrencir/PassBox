// @vitest-environment node
import "@vitest/web-worker";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PasswordChecker } from "./passwordCheck";

let checker: PasswordChecker;

beforeAll(async () => {
  checker = new PasswordChecker("ayse.yildirim@example.com");
  // Loads the word lists.
  await checker.check("");
}, 30_000);

afterAll(() => {
  checker.close();
});

it.each([
  ["", "too_short"],
  ["Xq7#vR2!pLz", "too_short"],
  // NFKC joins the last two characters into one, so only 11 of the 12 count.
  ["Xq7#vR2!pLo\u0308", "too_short"],
  ["aaaaaaaaaaaaaaaa", "too_weak"],
  ["Parola123456", "too_weak"],
  ["Ankara2024!!", "too_weak"],
  ["günaydınankara", "too_weak"],
  ["istanbul34istanbul", "too_weak"],
  ["seniseviyorum123", "too_weak"],
  ["passbox passbox", "too_weak"],
  // Her own address is the first thing that someone who knows her tries.
  ["ayse.yildirim1", "too_weak"],
  ["mavi kedi ekmek deniz", null],
  ["Çilek reçeli, yedi kavanoz", null],
  ["Xq7#vR2!pLz9", null],
])("%j → %s", async (password, problem) => {
  expect(await checker.check(password)).toBe(problem);
});

it("answers in the order of the questions", async () => {
  const answers: string[] = [];
  await Promise.all(
    ["mavi kedi ekmek deniz", "mavi", "Parola123456"].map(async (password) => {
      answers.push(`${password}: ${(await checker.check(password)) ?? "good"}`);
    }),
  );
  expect(answers).toEqual([
    "mavi kedi ekmek deniz: good",
    "mavi: too_short",
    "Parola123456: too_weak",
  ]);
});

it("loads the word lists again after a failure", async () => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage: (answer: { data: number }) => void = () => undefined;
    onerror: () => void = () => undefined;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
  }
  vi.stubGlobal("Worker", FakeWorker);
  const retried = new PasswordChecker("ayse@example.com");
  const first = retried.check("mavi kedi ekmek deniz");
  workers[0]?.onerror();
  await expect(first).rejects.toThrow("strength check failed");
  const second = retried.check("mavi kedi ekmek deniz");
  workers[1]?.onmessage({ data: 4 });
  expect(await second).toBeNull();
});
