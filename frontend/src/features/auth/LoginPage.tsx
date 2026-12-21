import { Link } from "react-router";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField, TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useSession, useSessionStore } from "./sessionContext";

export function LoginPage() {
  const { t } = useI18n();
  const store = useSessionStore();
  const session = useSession();
  const notice = session.status === "loggedOut" ? session.notice : undefined;
  return (
    <Page title={t("login.title")}>
      {notice && (
        <p role="alert" className="mt-4 text-danger">
          {t(notice)}
        </p>
      )}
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
      <p className="mt-6 text-sm">
        <Link to="/recover" className="text-muted hover:text-ink">
          {t("login.forgot")}
        </Link>
      </p>
      <p className="mt-2 text-sm text-muted">{t("login.noAccount")}</p>
    </Page>
  );
}
