import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/context";
import { Button } from "./Button";

/** Thousands of rows at once would make opening a list and typing a search slow. */
const rowsAtOnce = 100;

/**
 * Draws the first rows of a list, and the next ones when the user scrolls to them. Give it a new
 * key when the list is filtered, so that it starts again from the top.
 */
export function LongList<T>({
  items,
  first,
  children,
}: {
  items: readonly T[];
  /** Rows before those of the items. */
  first?: ReactNode;
  children: (item: T) => ReactNode;
}) {
  const { t, language } = useI18n();
  const [limit, setLimit] = useState(rowsAtOnce);
  const more = useRef<HTMLButtonElement>(null);
  const left = items.length - limit;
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
        {first}
        {items.slice(0, limit).map(children)}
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
            {t("list.showMore", { count: left.toLocaleString(language) })}
          </Button>
        </div>
      )}
    </>
  );
}
