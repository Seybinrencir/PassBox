import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { idleLimit, startAutoLock } from "./autoLock";

const lock = vi.fn();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  lock.mockReset();
  stop = startAutoLock(lock);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("locks after 15 minutes without activity, not before", () => {
  expect(idleLimit).toBe(900_000);
  vi.advanceTimersByTime(idleLimit - 1);
  expect(lock).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(lock).toHaveBeenCalledOnce();
});

it.each(["pointerdown", "pointermove", "keydown", "wheel", "touchstart"])(
  "starts counting again after %s",
  (activity) => {
    vi.advanceTimersByTime(idleLimit - 1000);
    window.dispatchEvent(new Event(activity));
    vi.advanceTimersByTime(idleLimit - 1000);
    expect(lock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(lock).toHaveBeenCalledOnce();
  },
);

it.each([
  ["a key press", () => window.dispatchEvent(new Event("keydown"))],
  ["coming back to the tab", () => document.dispatchEvent(new Event("visibilitychange"))],
])("%s after the computer slept locks instead of extending the time", (_name, wakeUp) => {
  // While a computer sleeps, its clock goes on but the timers do not run.
  vi.setSystemTime(Date.now() + idleLimit);
  expect(lock).not.toHaveBeenCalled();
  wakeUp();
  expect(lock).toHaveBeenCalledOnce();
});

it("locks when the page is left", () => {
  window.dispatchEvent(new Event("pagehide"));
  expect(lock).toHaveBeenCalledOnce();
});

it("does nothing after it is stopped", () => {
  stop();
  window.dispatchEvent(new Event("pagehide"));
  vi.advanceTimersByTime(2 * idleLimit);
  expect(lock).not.toHaveBeenCalled();
});
