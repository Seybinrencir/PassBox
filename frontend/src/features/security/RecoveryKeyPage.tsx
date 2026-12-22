import { useState } from "react";
import type { Account } from "../../api/account";
import { renewRecoveryKey } from "../../api/security";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { RecoveryKeyText } from "../auth/RecoveryKeyText";
import { BackLink } from "../../components/BackLink";
import { explainConfirmation } from "./password";
import { prepareRecoveryKey, type PreparedRecoveryKey } from "./recoveryKey";

const explain = explainConfirmation("lock.wrongPassword");

/** The old key works until the user has saved the new one: nothing is sent before that. */
export function RecoveryKeyPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const [prepared, setPrepared] = useState<PreparedRecoveryKey | null>(null);
  const [renewed, setRenewed] = useState(false);

  if (renewed) {
    return (
      <Page title={t("recoveryKey.title")}>
        <p role="status" className="mt-4 text-ok">
          {t("recoveryKey.done")}
        </p>
        <BackLink to="/security" label="security.back" />
      </Page>
    );
  }

  if (prepared) {
    return (
      <Page title={t("recoveryKey.saveTitle")}>
        <p className="mt-2 text-muted">{t("recovery.text")}</p>
        <p className="mt-2 text-muted">{t("recoveryKey.untilConfirmed")}</p>
        <RecoveryKeyText text={prepared.text} />
        <Form
          submit="recoveryKey.submit"
          explain={explain}
          onSubmit={async () => {
            await renewRecoveryKey(prepared.renewal);
            setRenewed(true);
          }}
        >
          <label className="flex items-center gap-3">
            <input type="checkbox" required className="size-5 accent-accent" />
            {t("recoveryKey.saved")}
          </label>
        </Form>
        <BackLink to="/security" label="recoveryKey.cancel" />
      </Page>
    );
  }

  return (
    <Page title={t("recoveryKey.title")}>
      <p className="mt-2 text-muted">{t("recoveryKey.text")}</p>
      <Form
        submit="register.next"
        explain={explain}
        onSubmit={async (field) => {
          setPrepared(await prepareRecoveryKey(account, field("password")));
        }}
      >
        <PasswordField
          name="password"
          label={t("field.masterPassword")}
          autoComplete="current-password"
          autoFocus
        />
      </Form>
      <BackLink to="/security" label="security.back" />
    </Page>
  );
}
