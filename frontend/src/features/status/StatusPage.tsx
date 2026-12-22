import { useEffect, useState } from "react";
import { isServerHealthy } from "../../api/health";
import { Button } from "../../components/Button";
import { Page } from "../../components/Page";
import { StatusRow } from "../../components/StatusRow";
import { useI18n } from "../../i18n/context";
import { checkEncryption } from "./encryptionCheck";

type State = "loading" | "ok" | "failed";

function dot(state: State) {
  return state === "loading" ? "neutral" : state;
}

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
    <Page title={t("status.title")}>
      <dl className="mt-6 divide-y divide-line border-y border-line" aria-live="polite">
        <StatusRow
          label={t("status.server")}
          state={dot(server)}
          value={t(`status.server.${server}`)}
        />
        <StatusRow
          label={t("status.connection")}
          state={secure ? "ok" : "failed"}
          value={t(secure ? "status.connection.secure" : "status.connection.insecure")}
        />
        <StatusRow
          label={t("status.encryption")}
          state={dot(encryption)}
          value={t(`status.encryption.${encryption}`)}
        />
        {unlockSeconds !== null && (
          <StatusRow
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
        <div className="mt-4">
          <Button onClick={retry}>{t("action.retry")}</Button>
        </div>
      )}
    </Page>
  );
}
