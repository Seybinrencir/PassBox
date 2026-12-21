import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clipboardLifetime, copySecret } from "./clipboard";

let clipboard = "";
let writable = true;
const writeText = vi.fn((text: string) => {
  if (!writable) return Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
  clipboard = text;
  return Promise.resolve();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  clipboard = "";
  writable = true;
});

afterEach(async () => {
  // Leaves no timer or listener of one test to the next.
  writable = true;
  await copySecret("");
  await vi.runAllTimersAsync();
  vi.useRealTimers();
});

it("clears a copied secret after 30 seconds", async () => {
  await copySecret("gizli-Parola-1");
  await vi.advanceTimersByTimeAsync(clipboardLifetime - 1);
  expect(clipboard).toBe("gizli-Parola-1");
  await vi.advanceTimersByTimeAsync(1);
  expect(clipboard).toBe("");
});

it("gives a new copy its own 30 seconds", async () => {
  await copySecret("first");
  await vi.advanceTimersByTimeAsync(20_000);
  await copySecret("second");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(clipboard).toBe("second");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(clipboard).toBe("");
});

it("clears at the next click or key press if the browser does not allow it before", async () => {
  await copySecret("gizli-Parola-1");
  writable = false;
  await vi.advanceTimersByTimeAsync(clipboardLifetime);
  expect(clipboard).toBe("gizli-Parola-1");

  // Firefox and Safari allow the write only during the user's action.
  writable = true;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(clipboard).toBe("");

  // It does not clear again what the user copies later.
  clipboard = "copied later";
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(clipboard).toBe("copied later");
});

it("does not report a copy that failed", async () => {
  writable = false;
  await expect(copySecret("gizli-Parola-1")).rejects.toThrow("Not allowed");
});
