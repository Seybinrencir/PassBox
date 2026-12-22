import { useState } from "react";
import type { Account } from "../../api/account";
import { disableTwoFactor, startTwoFactor } from "../../api/security";
import { BackLink } from "../../components/BackLink";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "../auth/sessionContext";
import { confirmPassword, explainConfirmation } from "./password";
import { TwoFactorSetup } from "./TwoFactorSetup";

/** Below this, the page suggests getting new backup codes. */
const fewCodes = 3;

type Step = "setup" | "enabled" | "on" | "disabled";

export function TwoFactorPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const store = useSessionStore();
  // Taken from the account only once: turning 2FA on or off changes the account halfway.
  const [step, setStep] = useState<Step>(account.two_factor ? "on" : "setup");
  const back = <BackLink to="/security" label="security.back" />;

  if (step === "setup") {
    return (
      <TwoFactorSetup
        text={t("twoFactor.start")}
        start={async (password) => {
          const { authKey } = await confirmPassword(account, password);
          return startTwoFactor(authKey);
        }}
        onConfirmed={() => store.reloadAccount()}
        finish={() => {
          setStep("enabled");
          return Promise.resolve();
        }}
        footer={back}
      />
    );
  }
  if (step === "enabled" || step === "disabled") {
    return (
      <Page title={t("twoFactor.title")}>
        <p role="status" className="mt-4 text-ok">
          {t(step === "enabled" ? "twoFactor.enabled" : "twoFactor.disabled")}
        </p>
        {back}
      </Page>
    );
  }
  const left = account.two_factor?.backup_codes_left ?? 0;
  return (
    <Page title={t("twoFactor.title")}>
      <p className="mt-2">{t("twoFactor.onText", { count: String(left) })}</p>
      {left <= fewCodes && <p className="mt-2 text-danger">{t("twoFactor.fewCodes")}</p>}
      <p className="mt-6 text-muted">
        {t(account.two_factor_required ? "twoFactor.offTextMandatory" : "twoFactor.offText")}
      </p>
      <Form
        submit="twoFactor.disable"
        look="secondary"
        explain={explainConfirmation("lock.wrongPassword")}
        onSubmit={async (field) => {
          const { authKey } = await confirmPassword(account, field("password"));
          await disableTwoFactor(authKey);
          setStep("disabled");
          await store.reloadAccount();
        }}
      >
        <PasswordField
          name="password"
          label={t("field.masterPassword")}
          autoComplete="current-password"
          autoFocus
        />
      </Form>
      {back}
    </Page>
  );
}
