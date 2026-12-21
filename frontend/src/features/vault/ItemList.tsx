import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Button, ButtonLink } from "../../components/Button";
import { Page } from "../../components/Page";
import { SelectField, TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { expiry, localToday, subtitle } from "./itemTypes";
import { matches } from "./search";
import { useByName, useFolders, useItems, type ListView } from "./vaultContext";
import type { Entry, Faulty } from "./vaultStore";

export function ItemList({
  view,
  onViewChange,
}: {
  view: ListView;
  onViewChange: (view: ListView) => void;
}) {
  const { t, language } = useI18n();
  const { entries, faulty } = useItems();
  const byName = useByName();
  const folders = useFolders();
  // Typing stays quick, while a list of thousands of items follows a moment later.
  const query = useDeferredValue(view.query);
  // A folder that was deleted elsewhere is not offered any more.
  const filter =
    ["all", "favorites", "none"].includes(view.filter) ||
    folders.some(({ id }) => id === view.filter)
      ? view.filter
      : "all";

  const secrets = useMemo(
    () => entries.filter(({ item }) => item.type !== "folder").sort(byName),
    [entries, byName],
  );
  const shown = useMemo(() => {
    const folderIds = new Set(folders.map(({ id }) => id));
    return secrets.filter(({ item, search }) => {
      if (item.type === "folder" || !matches(search, query)) return false;
      if (filter === "favorites") return item.favorite;
      // An item in a deleted folder is shown without a folder.
      if (filter === "none") return item.folderId === null || !folderIds.has(item.folderId);
      return filter === "all" || item.folderId === filter;
    });
  }, [secrets, folders, filter, query]);
  const today = localToday();
  const count = shown.length;

  return (
    <Page title={t("vault.title")}>
      <div className="mt-6">
        <ButtonLink to="/new">{t("vault.newItem")}</ButtonLink>
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_12rem]">
        <TextField
          type="search"
          label={t("vault.search")}
          value={view.query}
          onChange={(event) => {
            onViewChange({ ...view, query: event.target.value });
          }}
          autoComplete="off"
          spellCheck={false}
        />
        <SelectField
          label={t("vault.show")}
          value={filter}
          onChange={(event) => {
            onViewChange({ ...view, filter: event.target.value });
          }}
        >
          <option value="all">{t("vault.allItems")}</option>
          <option value="favorites">{t("vault.favorites")}</option>
          <option value="none">{t("vault.noFolder")}</option>
          {folders.map(({ id, item }) => (
            <option key={id} value={id}>
              {item.name}
            </option>
          ))}
        </SelectField>
      </div>
      {folders.some(({ id }) => id === filter) && (
        <p className="mt-3 text-sm">
          <Link to={`/items/${filter}`} className="text-accent hover:text-accent-strong">
            {t("vault.editFolder")}
          </Link>
        </p>
      )}

      {secrets.length + faulty.length === 0 ? (
        <p className="mt-8">{t("vault.empty")}</p>
      ) : (
        <>
          <p role="status" className="mt-6 text-sm text-muted">
            {count === 0
              ? t("vault.noMatch")
              : t(count === 1 ? "vault.count.one" : "vault.count.other", {
                  count: count.toLocaleString(language),
                })}
          </p>
          {count + faulty.length > 0 && (
            // A new search starts again from the top, with the first rows only.
            <Rows key={`${filter}\n${query}`} faulty={faulty} shown={shown} today={today} />
          )}
        </>
      )}
    </Page>
  );
}

/** Thousands of rows at once would make opening the vault and typing a search slow. */
const rowsAtOnce = 100;

function Rows({
  faulty,
  shown,
  today,
}: {
  faulty: readonly Faulty[];
  shown: readonly Entry[];
  today: string;
}) {
  const { t, language } = useI18n();
  const [limit, setLimit] = useState(rowsAtOnce);
  const more = useRef<HTMLButtonElement>(null);
  const left = shown.length - limit;
  const hasMore = left > 0;

  // The next rows come when the button scrolls into view, as well as when it is clicked.
  useEffect(() => {
    const button = more.current;
    if (!hasMore || !button || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((changes) => {
      if (changes.some(({ isIntersecting }) => isIntersecting)) {
        setLimit((current) => current + rowsAtOnce);
      }
    });
    observer.observe(button);
    return () => {
      observer.disconnect();
    };
  }, [hasMore]);

  return (
    <>
      <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-surface">
        {faulty.map((item) => (
          <FaultyRow key={item.id} item={item} />
        ))}
        {shown.slice(0, limit).map((entry) => (
          <Row key={entry.id} entry={entry} today={today} />
        ))}
      </ul>
      {hasMore && (
        <div className="mt-4">
          <Button
            ref={more}
            look="secondary"
            onClick={() => {
              setLimit(limit + rowsAtOnce);
            }}
          >
            {t("vault.showMore", { count: left.toLocaleString(language) })}
          </Button>
        </div>
      )}
    </>
  );
}

const rowClass = "flex items-center gap-3 px-4 py-3 hover:bg-page";

/** Memoized: typing in the search box does not draw again the items that stay. */
const Row = memo(function Row({ entry, today }: { entry: Entry; today: string }) {
  const { t } = useI18n();
  const { item } = entry;
  const due = expiry(item, today);
  return (
    <li>
      <Link to={`/items/${entry.id}`} className={rowClass}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{item.name}</span>
          <span className="block truncate text-sm text-muted">
            {subtitle(item) || t(`type.${item.type}`)}
          </span>
        </span>
        {due && (
          <span className="rounded-sm border border-danger px-1.5 text-xs text-danger">
            {t(due === "expired" ? "item.expired" : "item.expiresSoon")}
          </span>
        )}
        {item.type !== "folder" && item.favorite && (
          <span role="img" aria-label={t("field.favorite")} className="text-accent">
            ★
          </span>
        )}
        <span className="w-24 shrink-0 text-right text-xs text-muted">
          {t(`type.${item.type}`)}
        </span>
      </Link>
    </li>
  );
});

function FaultyRow({ item }: { item: Faulty }) {
  const { t } = useI18n();
  return (
    <li>
      <Link to={`/items/${item.id}`} className={`${rowClass} text-danger`}>
        {t("vault.faulty")}
      </Link>
    </li>
  );
}
