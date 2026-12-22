import { useState } from "react";
import { getHistory, type EventPage, type HistoryEvent } from "../../api/security";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { isMessageKey, type MessageKey } from "../../i18n/messages";
import { BackLink } from "../../components/BackLink";
import { useDescribe } from "../../components/device";
import { Loading } from "../../components/Loading";
import { useLoad } from "../../components/useLoad";

function firstPage(): Promise<EventPage> {
  return getHistory(null);
}

export function HistoryPage() {
  const { t } = useI18n();
  const [state, reload] = useLoad(firstPage);
  // The pages after the first one, which the user asked for.
  const [older, setOlder] = useState<EventPage[]>([]);

  return (
    <Page title={t("history.title")}>
      <p className="mt-2 text-muted">{t("history.text")}</p>
      <Loading state={state} onRetry={reload}>
        {(first) => {
          const pages = [first, ...older];
          const events = pages.flatMap((page) => page.events);
          const next = pages.at(-1)?.next ?? null;
          if (events.length === 0) return <p className="mt-6">{t("history.empty")}</p>;
          return (
            <>
              <ul className="mt-6 divide-y divide-line rounded-md border border-line bg-surface">
                {events.map((event) => (
                  <EventRow key={event.id} event={event} />
                ))}
              </ul>
              {next && (
                <Form
                  submit="history.more"
                  look="secondary"
                  onSubmit={async () => {
                    const page = await getHistory(next);
                    setOlder((previous) => [...previous, page]);
                  }}
                />
              )}
            </>
          );
        }}
      </Loading>
      <BackLink to="/security" label="security.back" />
    </Page>
  );
}

function eventText(event: string): MessageKey {
  const key = `event.${event}`;
  // An event that a newer server knows and this interface does not.
  return isMessageKey(key) ? key : "event.other";
}

function EventRow({ event }: { event: HistoryEvent }) {
  const { t } = useI18n();
  const describe = useDescribe();
  // What an admin did to the account does not say from where.
  const known = event.ip !== null || event.browser !== null || event.os !== null;
  return (
    <li className="px-4 py-3">
      <p className="font-medium">{t(eventText(event.event))}</p>
      {event.target && <p className="text-sm break-all">{event.target}</p>}
      <p className="text-sm text-muted">
        {describe.time(event.created_at)}
        {known && ` · ${describe.device(event)}`}
        {event.ip && ` · ${event.ip}`}
      </p>
    </li>
  );
}
