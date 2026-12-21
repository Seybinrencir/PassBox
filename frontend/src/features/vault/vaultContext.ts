import { createContext, use, useMemo, useSyncExternalStore } from "react";
import { useI18n } from "../../i18n/context";
import type { Entry, Faulty, VaultStore } from "./vaultStore";

export const VaultContext = createContext<VaultStore | null>(null);

export function useVaultStore(): VaultStore {
  const store = use(VaultContext);
  if (!store) throw new Error("useVaultStore must be called inside VaultContext.");
  return store;
}

/** The items of the open vault. The vault page shows the screens only once they are loaded. */
export function useItems(): { entries: readonly Entry[]; faulty: readonly Faulty[] } {
  const store = useVaultStore();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  if (state.status !== "ready") throw new Error("The items are not loaded yet.");
  return state;
}

/** What the list shows. It stays while the user opens an item and comes back. */
export interface ListView {
  query: string;
  /** "all", "favorites", "none" for items without a folder, or the ID of a folder. */
  filter: string;
}

/** Sorts by name the way the language of the interface does, with 2 before 10. */
export function useByName(): (a: Entry, b: Entry) => number {
  const { language } = useI18n();
  return useMemo(() => {
    const collator = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
    return (a, b) => collator.compare(a.item.name, b.item.name) || (a.id < b.id ? -1 : 1);
  }, [language]);
}

export function useFolders(): Entry[] {
  const { entries } = useItems();
  const byName = useByName();
  return useMemo(
    () => entries.filter(({ item }) => item.type === "folder").sort(byName),
    [entries, byName],
  );
}
