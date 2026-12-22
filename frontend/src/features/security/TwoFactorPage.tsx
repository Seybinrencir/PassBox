import { useState } from "react";
import type { Account } from "../../api/account";
import { confirmTwoFactor, disableTwoFactor, startTwoFactor } from "../../api/security";
import { CopyButton } from "../../components/CopyButton";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField, TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "../auth/sessionContext";
import { BackLink } from "../../components/BackLink";
import { confirmPassword, explainConfirmation } from "./password";
import { QrCode } from "./QrCode";

const explain = explainConfirmation("lock.wrongPassword");
/** Below this, the page suggests getting new backup codes. */
const fewCodes = 3;

type Step =
  | { name: "start" }
  | { name: "scan"; secret: string; uri: string }
  | { name: "codes"; codes: string[] }
  | { name: "enabled" }
  | { name: "on" }
  | { name: "disabled" };

/**
 * The steps stay on this page even after the account shows 2FA as on: the backup codes must not
 * disappear before the user has saved them.
 */
export function TwoFactorPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const store = useSessionStore();
  const [step, setStep] = useState<Step>(() =>
    account.two_factor ? { name: "on" } : { name: "start" },
  );
  const back = <BackLink to="/security" label="security.back" />;
  const passwordField = (
    <PasswordField
      name="password"
      label={t("field.masterPassword")}
      autoComplete="current-password"
      autoFocus
    />
  );

  switch (step.name) {
    case "start":
      return (
        <Page title={t("twoFactor.title")}>
          <p className="mt-2 text-muted">{t("twoFactor.start")}</p>
          <Form
            submit="register.next"
            explain={explain}
            onSubmit={async (field) => {
              const { authKey } = await confirmPassword(account, field("password"));
              setStep({ name: "scan", ...(await startTwoFactor(authKey)) });
            }}
          >
            {passwordField}
          </Form>
          {back}
        </Page>
      );
    case "scan":
      return (
        <Page title={t("twoFactor.scanTitle")}>
          <p className="mt-2 text-muted">{t("twoFactor.scan")}</p>
          <div className="mt-6">
            <QrCode text={step.uri} label={t("twoFactor.qr")} />
          </div>
          <p className="mt-6 text-sm text-muted">{t("twoFactor.secret")}</p>
          <p className="mb-3 font-mono break-all select-all">
            {step.secret.match(/.{1,4}/g)?.join(" ")}
          </p>
          <CopyButton text={step.secret} size="small" />
          <Form
            submit="twoFactor.confirm"
            onSubmit={async (field) => {
              const codes = await confirmTwoFactor(field("code"));
              setStep({ name: "codes", codes });
              await store.reloadAccount();
            }}
          >
            <TextField
              name="code"
              label={t("twoFactor.code")}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
            />
          </Form>
          {back}
        </Page>
      );
    case "codes":
      return (
        <Page title={t("twoFactor.codesTitle")}>
          <p className="mt-2 text-muted">{t("twoFactor.codesText")}</p>
          <ul className="my-5 grid gap-1 rounded-md border border-line bg-surface p-4 font-mono sm:grid-cols-2">
            {step.codes.map((code) => (
              <li key={code} className="select-all">
                {code}
              </li>
            ))}
          </ul>
          <CopyButton text={step.codes.join("\n")} />
          <Form
            submit="twoFactor.finish"
            onSubmit={() => {
              setStep({ name: "enabled" });
              return Promise.resolve();
            }}
          >
            <label className="flex items-center gap-3">
              <input type="checkbox" required className="size-5 accent-accent" />
              {t("twoFactor.codesSaved")}
            </label>
          </Form>
        </Page>
      );
    case "enabled":
    case "disabled":
      return (
        <Page title={t("twoFactor.title")}>
          <p role="status" className="mt-4 text-ok">
            {t(step.name === "enabled" ? "twoFactor.enabled" : "twoFactor.disabled")}
          </p>
          {back}
        </Page>
      );
    case "on": {
      const left = account.two_factor?.backup_codes_left ?? 0;
      return (
        <Page title={t("twoFactor.title")}>
          <p className="mt-2">{t("twoFactor.onText", { count: String(left) })}</p>
          {left <= fewCodes && <p className="mt-2 text-danger">{t("twoFactor.fewCodes")}</p>}
          <p className="mt-6 text-muted">{t("twoFactor.offText")}</p>
          <Form
            submit="twoFactor.disable"
            look="secondary"
            explain={explain}
            onSubmit={async (field) => {
              const { authKey } = await confirmPassword(account, field("password"));
              await disableTwoFactor(authKey);
              setStep({ name: "disabled" });
              await store.reloadAccount();
            }}
          >
            {passwordField}
          </Form>
          {back}
        </Page>
      );
    }
  }
}
