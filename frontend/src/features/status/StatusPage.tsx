import { useEffect, useState } from "react";

import { isServerHealthy } from "../../api/health";
import { useI18n } from "../../i18n/context";

type ServerState = "checking" | "ok" | "down";

/** Kurulumun çalıştığını gösteren geçici ana sayfa. Aşama 3'te yerini giriş ekranı alır. */
export function StatusPage() {
  const { t } = useI18n();
  const [server, setServer] = useState<ServerState>("checking");
  const [attempt, setAttempt] = useState(0);
  const secure = window.isSecureContext;

  useEffect(() => {
    const controller = new AbortController();
    void isServerHealthy(controller.signal).then((healthy) => {
      if (!controller.signal.aborted) setServer(healthy ? "ok" : "down");
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  return (
    <>
      <h1 className="text-2xl font-semibold">{t("status.title")}</h1>

      <dl
        aria-live="polite"
        className="mt-6 divide-y divide-line rounded-lg border border-line bg-surface"
      >
        <StatusRow
          label={t("status.server")}
          value={t(`status.server.${server}`)}
          failed={server === "down"}
          help={server === "down" ? t("status.server.down.help") : undefined}
        />
        <StatusRow
          label={t("status.connection")}
          value={t(secure ? "status.connection.secure" : "status.connection.insecure")}
          failed={!secure}
          help={secure ? undefined : t("status.connection.insecure.help")}
        />
      </dl>

      {server === "down" && (
        <button
          type="button"
          onClick={() => {
            setServer("checking");
            setAttempt((count) => count + 1);
          }}
          className="mt-6 cursor-pointer rounded-md border border-line bg-surface px-4 py-2 text-sm font-medium hover:border-accent"
        >
          {t("status.retry")}
        </button>
      )}
    </>
  );
}

interface StatusRowProps {
  label: string;
  value: string;
  failed: boolean;
  help: string | undefined;
}

function StatusRow({ label, value, failed, help }: StatusRowProps) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-muted">{label}</dt>
        <dd className={failed ? "font-medium text-danger" : "font-medium"}>{value}</dd>
      </div>
      {help !== undefined && <dd className="mt-1 text-sm text-muted">{help}</dd>}
    </div>
  );
}
