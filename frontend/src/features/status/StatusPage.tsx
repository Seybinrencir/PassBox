import { useEffect, useState } from "react";
import { isServerHealthy } from "../../api/health";
import { useI18n } from "../../i18n/context";
import { checkEncryption } from "./encryptionCheck";

type State = "loading" | "ok" | "failed";

const dotColor = { loading: "bg-muted", ok: "bg-ok", failed: "bg-danger" };

export function StatusPage() {
  const { t, language } = useI18n();
  const [server, setServer] = useState<State>("loading");
  const [attempt, setAttempt] = useState(0);
  const [encryption, setEncryption] = useState<State>("loading");
  const [unlockSeconds, setUnlockSeconds] = useState<number | null>(null);
  const secure = window.isSecureContext;

  useEffect(() => {
    const controller = new AbortController();
    void isServerHealthy(controller.signal).then((healthy) => {
      if (!controller.signal.aborted) setServer(healthy ? "ok" : "failed");
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    let current = true;
    checkEncryption().then(
      (seconds) => {
        if (!current) return;
        setEncryption("ok");
        setUnlockSeconds(seconds);
      },
      () => {
        if (current) setEncryption("failed");
      },
    );
    return () => {
      current = false;
    };
  }, []);

  const retry = () => {
    setServer("loading");
    setAttempt((previous) => previous + 1);
  };

  return (
    <section aria-labelledby="status-title">
      <h1 id="status-title" className="text-2xl font-semibold tracking-tight">
        {t("status.title")}
      </h1>

      <dl className="mt-6 divide-y divide-line border-y border-line" aria-live="polite">
        <Row label={t("status.server")} state={server} value={t(`status.server.${server}`)} />
        <Row
          label={t("status.connection")}
          state={secure ? "ok" : "failed"}
          value={t(secure ? "status.connection.secure" : "status.connection.insecure")}
        />
        <Row
          label={t("status.encryption")}
          state={encryption}
          value={t(`status.encryption.${encryption}`)}
        />
        {unlockSeconds !== null && (
          <Row
            label={t("status.unlockTime")}
            state="ok"
            value={unlockSeconds.toLocaleString(language, {
              style: "unit",
              unit: "second",
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          />
        )}
      </dl>

      {!secure && <p className="mt-4 text-danger">{t("status.insecureHelp")}</p>}
      {server === "failed" && (
        <button
          type="button"
          onClick={retry}
          className="mt-4 rounded-md bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-strong"
        >
          {t("status.retry")}
        </button>
      )}
      <p className="mt-6 text-muted">{t("status.next")}</p>
    </section>
  );
}

function Row({ label, state, value }: { label: string; state: State; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={`size-2 rounded-full ${dotColor[state]}`} />
        {value}
      </dd>
    </div>
  );
}
