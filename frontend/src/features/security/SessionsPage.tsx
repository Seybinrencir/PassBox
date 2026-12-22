import { useState } from "react";
import {
  closeOtherSessions,
  closeSession,
  listSessions,
  type SessionInfo,
} from "../../api/security";
import { Badge } from "../../components/Badge";
import { ClosableRow } from "../../components/ClosableRow";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import type { MessageKey } from "../../i18n/messages";
import { BackLink } from "../../components/BackLink";
import { useDescribe } from "../../components/device";
import { Loading } from "../../components/Loading";
import { useLoad } from "../../components/useLoad";

export function SessionsPage() {
  const { t } = useI18n();
  const [state, reload] = useLoad(listSessions);
  const [done, setDone] = useState<MessageKey | null>(null);

  const closed = (text: MessageKey) => {
    setDone(text);
    reload();
  };

  return (
    <Page title={t("sessions.title")}>
      <p className="mt-2 text-muted">{t("sessions.text")}</p>
      <Loading state={state} onRetry={reload}>
        {(sessions) => (
          <>
            <ul className="mt-6 divide-y divide-line rounded-md border border-line bg-surface">
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  onClosed={() => {
                    closed("sessions.closed");
                  }}
                />
              ))}
            </ul>
            {sessions.some(({ current }) => !current) && (
              <Form
                submit="sessions.closeOthers"
                look="secondary"
                onSubmit={async () => {
                  await closeOtherSessions();
                  closed("sessions.othersClosed");
                }}
              />
            )}
          </>
        )}
      </Loading>
      <p role="status" className="mt-4 text-sm text-muted">
        {done && t(done)}
      </p>
      <BackLink to="/security" label="security.back" />
    </Page>
  );
}

function SessionRow({ session, onClosed }: { session: SessionInfo; onClosed: () => void }) {
  const { t } = useI18n();
  const describe = useDescribe();
  const device = describe.device(session);
  return (
    <ClosableRow
      label="sessions.close"
      name={t("sessions.closeNamed", { device })}
      onClose={session.current ? null : () => closeSession(session.id)}
      onClosed={onClosed}
    >
      <p className="flex flex-wrap items-center gap-2 font-medium">
        {device}
        {session.current && <Badge>{t("sessions.current")}</Badge>}
      </p>
      <p className="text-sm text-muted">
        {t("sessions.lastSeen", { date: describe.time(session.last_seen_at) })}
        {session.ip && ` · ${session.ip}`}
      </p>
      <p className="text-sm text-muted">
        {t("sessions.since", { date: describe.time(session.created_at) })}
      </p>
    </ClosableRow>
  );
}
