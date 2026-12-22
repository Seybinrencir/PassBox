import { useCallback, useEffect, useState } from "react";

export type Loaded<T> =
  { status: "loading" } | { status: "failed"; error: unknown } | { status: "ready"; data: T };

/**
 * Loads data for a screen. `reload` fetches it again and keeps showing the old data meanwhile, so
 * a list does not flash after a change. `update` changes the data that is shown, for a change whose
 * result is known without asking the server again. `load` must not change between renders.
 */
export function useLoad<T>(
  load: () => Promise<T>,
): [Loaded<T>, () => void, (change: (data: T) => T) => void] {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load().then(
      (data) => {
        if (current) setState({ status: "ready", data });
      },
      (error: unknown) => {
        if (current) setState({ status: "failed", error });
      },
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const reload = useCallback(() => {
    setAttempt((previous) => previous + 1);
  }, []);
  const update = useCallback((change: (data: T) => T) => {
    setState((previous) =>
      previous.status === "ready" ? { status: "ready", data: change(previous.data) } : previous,
    );
  }, []);
  return [state, reload, update];
}
