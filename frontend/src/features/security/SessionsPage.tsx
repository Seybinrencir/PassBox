import { useState } from "react";
import { ApiError } from "../../api/client";
import {
  closeOtherSessions,
  closeSession,
  listSessions,
  type SessionInfo,
} from "../../api/security";
import { Button } from "../../components/Button";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { BackLink } from "../vault/BackLink";
import { useDescribe } from "./device";
import { Loading } from "./Loading";
import { useLoad } from "./useLoad";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const device = describe.device(session);

  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      await closeSession(session.id);
      onClosed();
    } catch (caught) {
      // Closed already, for example by its own logout.
      if (caught instanceof ApiError && caught.status === 404) onClosed();
      else setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {device}
          {session.current && (
            <span className="ml-2 rounded-sm border border-accent px-1.5 text-xs text-accent">
              {t("sessions.current")}
            </span>
          )}
        </p>
        <p className="text-sm text-muted">
          {t("sessions.lastSeen", { date: describe.time(session.last_seen_at) })}
          {session.ip && ` · ${session.ip}`}
        </p>
        <p className="text-sm text-muted">
          {t("sessions.since", { date: describe.time(session.created_at) })}
        </p>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {t(error)}
          </p>
        )}
      </div>
      {!session.current && (
        <Button
          look="secondary"
          size="small"
          aria-label={t("sessions.closeNamed", { device })}
          aria-disabled={busy}
          onClick={() => {
            if (!busy) void close();
          }}
        >
          {t(busy ? "form.busy" : "sessions.close")}
        </Button>
      )}
    </li>
  );
}
