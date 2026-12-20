/** How long the vault stays open without activity. */
export const idleLimit = 15 * 60 * 1000;

const activities = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];

/** Calls `lock` after 15 minutes without activity and when the page is left. Returns how to stop. */
export function startAutoLock(lock: () => void): () => void {
  let lastActivity = Date.now();
  const check = () => {
    if (Date.now() - lastActivity >= idleLimit) lock();
  };
  const onActivity = () => {
    // The check comes first: when a computer wakes up, a key press can arrive before the timer.
    check();
    lastActivity = Date.now();
  };

  // Timers stop while a computer sleeps, so it is the clock that decides and not a single timer.
  const timer = setInterval(check, 1000);
  const controller = new AbortController();
  const { signal } = controller;
  for (const activity of activities) {
    window.addEventListener(activity, onActivity, { signal, capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", check, { signal });
  // Browsers can keep a page that was left in memory, together with the vault key.
  window.addEventListener("pagehide", lock, { signal });
  return () => {
    clearInterval(timer);
    controller.abort();
  };
}
