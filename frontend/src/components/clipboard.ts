/** How long a copied secret stays in the clipboard. */
export const clipboardLifetime = 30_000;

const userActions = ["pointerdown", "pointerup", "keydown"];
let timer: ReturnType<typeof setTimeout> | undefined;
let waiting: AbortController | null = null;

/**
 * Copies the text and clears the clipboard 30 seconds later. Copying something else in PassBox
 * starts the 30 seconds again. Whatever the user copies elsewhere in the meantime is cleared too:
 * a page cannot read the clipboard without asking for permission.
 */
export async function copySecret(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
  stopClearing();
  timer = setTimeout(() => void clear(), clipboardLifetime);
}

function stopClearing(): void {
  clearTimeout(timer);
  waiting?.abort();
  waiting = null;
}

async function clear(): Promise<void> {
  try {
    await navigator.clipboard.writeText("");
  } catch {
    // Firefox and Safari let a page write to the clipboard only right after a click or a key
    // press, and Chromium only while the page has the focus. The first chance clears it.
    clearAtFirstChance();
  }
}

function clearAtFirstChance(): void {
  waiting = new AbortController();
  const { signal } = waiting;
  // Called inside the event, the only moment in which the browser allows the write.
  const attempt = () => {
    navigator.clipboard.writeText("").then(stopClearing, () => undefined);
  };
  for (const action of userActions) {
    window.addEventListener(action, attempt, { capture: true, signal });
  }
  window.addEventListener("focus", attempt, { signal });
}
