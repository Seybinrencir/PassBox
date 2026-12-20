import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField, TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "./sessionContext";

export function LoginPage() {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <Page title={t("login.title")}>
      <Form
        submit="login.submit"
        onSubmit={(field) => store.logIn(field("email"), field("password"))}
      >
        <TextField
          name="email"
          type="email"
          label={t("field.email")}
          autoComplete="username"
          required
          autoFocus
        />
        <PasswordField
          name="password"
          label={t("field.masterPassword")}
          autoComplete="current-password"
        />
      </Form>
      <p className="mt-6 text-sm text-muted">{t("login.noAccount")}</p>
    </Page>
  );
}
