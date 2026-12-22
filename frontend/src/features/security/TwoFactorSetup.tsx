import { useState, type ReactNode } from "react";
import { confirmTwoFactor, type TwoFactorSetup as Setup } from "../../api/security";
import { CopyButton } from "../../components/CopyButton";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField, TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { explainConfirmation } from "./password";
import { QrCode } from "./QrCode";

interface Props {
  /** Why 2FA, said above the Master Password. */
  text: string;
  /** Checks the Master Password and gives what the authenticator app needs. */
  start: (password: string) => Promise<Setup>;
  /** 2FA is on, and the backup codes are on the screen. */
  onConfirmed?: () => Promise<void>;
  /** The user has saved the backup codes. */
  finish: () => Promise<void>;
  /** The way out, until 2FA is on. */
  footer: ReactNode;
}

type Step =
  { name: "password" } | ({ name: "scan" } & Setup) | { name: "codes"; codes: string[] };

/**
 * From the Master Password to the saved backup codes. The codes stay on this page even after the
 * account shows 2FA as on: they must not disappear before the user has saved them.
 */
export function TwoFactorSetup({ text, start, onConfirmed, finish, footer }: Props) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>({ name: "password" });
  switch (step.name) {
    case "password":
      return (
        <Page title={t("twoFactor.title")}>
          <p className="mt-2 text-muted">{text}</p>
          <Form
            submit="register.next"
            explain={explainConfirmation("lock.wrongPassword")}
            onSubmit={async (field) => {
              setStep({ name: "scan", ...(await start(field("password"))) });
            }}
          >
            <PasswordField
              name="password"
              label={t("field.masterPassword")}
              autoComplete="current-password"
              autoFocus
            />
          </Form>
          {footer}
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
              setStep({ name: "codes", codes: await confirmTwoFactor(field("code")) });
              await onConfirmed?.();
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
          {footer}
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
          <Form submit="twoFactor.finish" onSubmit={finish}>
            <label className="flex items-center gap-3">
              <input type="checkbox" required className="size-5 accent-accent" />
              {t("twoFactor.codesSaved")}
            </label>
          </Form>
        </Page>
      );
  }
}
