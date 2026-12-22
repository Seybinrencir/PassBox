import { useState } from "react";
import type { Account } from "../../api/account";
import { changePassword } from "../../api/security";
import { BackLink } from "../../components/BackLink";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { FormError } from "../../i18n/errors";
import { NewPasswordFields, useNewPassword } from "../auth/NewPasswordFields";
import { useSessionStore } from "../auth/sessionContext";
import { explainConfirmation, prepareNewPassword } from "./password";

const explain = explainConfirmation("changePassword.wrong");

export function PasswordPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const store = useSessionStore();
  const newPassword = useNewPassword(account.email);
  const [changed, setChanged] = useState(false);

  if (changed) {
    return (
      <Page title={t("changePassword.title")}>
        <p role="status" className="mt-4 text-ok">
          {t("changePassword.done")}
        </p>
        <BackLink to="/security" label="security.back" />
      </Page>
    );
  }

  return (
    <Page title={t("changePassword.title")}>
      <p className="mt-2 text-muted">{t("changePassword.text")}</p>
      <Form
        submit="changePassword.submit"
        explain={explain}
        onSubmit={async (field) => {
          const current = field("current");
          const next = field("password");
          await newPassword.check(next, field("repeated"));
          if (next.normalize("NFKC") === current.normalize("NFKC")) {
            throw new FormError("changePassword.same");
          }
          await changePassword(await prepareNewPassword(account, current, next));
          await store.passwordChanged();
          setChanged(true);
        }}
      >
        <PasswordField
          name="current"
          label={t("changePassword.current")}
          autoComplete="current-password"
          autoFocus
        />
        <NewPasswordFields
          label="changePassword.new"
          repeatLabel="changePassword.repeat"
          autoFocus={false}
          onType={newPassword.onType}
          verdict={newPassword.verdict}
        />
      </Form>
      <BackLink to="/security" label="security.back" />
    </Page>
  );
}
