import { useState } from "react";
import {
  getSystemStatus,
  mailServerAnswer,
  sendTestEmail,
  type SystemStatus,
} from "../../api/admin";
import { BackLink } from "../../components/BackLink";
import { useDescribe } from "../../components/device";
import { Form } from "../../components/Form";
import { Loading } from "../../components/Loading";
import { Page } from "../../components/Page";
import { StatusRow } from "../../components/StatusRow";
import { useLoad } from "../../components/useLoad";
import { useI18n } from "../../i18n/context";

/** With less than this part of the disk free, the page warns. */
const lowDisk = 0.1;

export function SystemPage({ own }: { own: string }) {
  const { t } = useI18n();
  const [state, reload, update] = useLoad(getSystemStatus);
  return (
    <Page title={t("system.title")}>
      <Loading state={state} onRetry={reload}>
        {(status) => (
          <>
            <StatusList status={status} />
            <Form
              submit="system.again"
              look="secondary"
              onSubmit={async () => {
                const fresh = await getSystemStatus();
                update(() => fresh);
              }}
            />
            <TestEmail setUp={status.email} own={own} />
          </>
        )}
      </Loading>
      <BackLink to="/admin" label="admin.back" />
    </Page>
  );
}

function StatusList({ status }: { status: SystemStatus }) {
  const { t, language } = useI18n();
  const describe = useDescribe();
  const { free, total } = status.disk;
  const low = free / total < lowDisk;
  const size = (bytes: number) =>
    (bytes / 1e9).toLocaleString(language, {
      style: "unit",
      unit: "gigabyte",
      maximumFractionDigits: 1,
    });
  return (
    <dl className="mt-6 divide-y divide-line border-y border-line" aria-live="polite">
      {(["database", "redis", "worker"] as const).map((name) => {
        const running = status.services[name];
        return (
          <StatusRow
            key={name}
            label={t(`system.${name}`)}
            state={running ? "ok" : "failed"}
            value={t(running ? "status.server.ok" : "status.server.failed")}
            help={!running && t(`system.${name}.help`)}
          />
        );
      })}
      <StatusRow
        label={t("system.disk")}
        state={low ? "failed" : "ok"}
        value={t("system.disk.free", { free: size(free), total: size(total) })}
        help={low && t("system.disk.low")}
      />
      <StatusRow
        label={t("system.backup")}
        state={status.last_backup ? "ok" : "failed"}
        value={status.last_backup ? describe.time(status.last_backup) : t("system.backup.none")}
        help={!status.last_backup && t("system.backup.help")}
      />
      <StatusRow
        label={t("field.email")}
        state={status.email ? "ok" : "neutral"}
        value={t(status.email ? "system.email.on" : "system.email.off")}
        help={!status.email && t("system.email.help")}
      />
    </dl>
  );
}

function TestEmail({ setUp, own }: { setUp: boolean; own: string }) {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  if (!setUp) return null;
  return (
    <section className="mt-10">
      <h2 className="font-medium">{t("system.test.title")}</h2>
      <p className="mt-1 text-sm text-muted">{t("system.test.text", { email: own })}</p>
      <Form
        submit="system.test.send"
        look="secondary"
        detail={answer && <span className="mt-2 block font-mono text-sm break-words">{answer}</span>}
        onSubmit={async () => {
          setSent(false);
          try {
            await sendTestEmail();
            setSent(true);
          } catch (error) {
            setAnswer(mailServerAnswer(error));
            throw error;
          }
        }}
      />
      <p role="status" className="mt-4 text-sm text-ok">
        {sent && t("system.test.sent", { email: own })}
      </p>
    </section>
  );
}
