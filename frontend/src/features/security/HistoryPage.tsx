import { useState } from "react";
import { getHistory, type EventPage, type HistoryEvent } from "../../api/security";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { messages, type MessageKey } from "../../i18n/messages";
import { BackLink } from "../vault/BackLink";
import { useDescribe } from "./device";
import { Loading } from "./Loading";
import { useLoad } from "./useLoad";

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
  return Object.hasOwn(messages.en, key) ? (key as MessageKey) : "event.other";
}

function EventRow({ event }: { event: HistoryEvent }) {
  const { t } = useI18n();
  const describe = useDescribe();
  return (
    <li className="px-4 py-3">
      <p className="font-medium">{t(eventText(event.event))}</p>
      <p className="text-sm text-muted">
        {describe.time(event.created_at)} · {describe.device(event)}
        {event.ip && ` · ${event.ip}`}
      </p>
    </li>
  );
}
