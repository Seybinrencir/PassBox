import { Link } from "react-router";
import { Button } from "../../components/Button";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { PasswordField } from "../../components/TextField";
import { CryptoError } from "../../crypto/error";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { useSessionStore } from "./sessionContext";

/** The server is not asked whether the password is right: only the right one opens the vault. */
function explain(error: unknown): MessageKey {
  const wrongPassword = error instanceof CryptoError && error.code === "decrypt";
  return wrongPassword ? "lock.wrongPassword" : errorText(error);
}

export function LockPage({ email }: { email: string }) {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <Page title={t("lock.title")}>
      <p className="mt-2 text-muted">{t("lock.text", { email })}</p>
      <Form
        submit="lock.submit"
        explain={explain}
        onSubmit={(field) => store.unlock(field("password"))}
      >
        <PasswordField
          name="password"
          label={t("field.masterPassword")}
          autoComplete="current-password"
          autoFocus
        />
      </Form>
      <p className="mt-4 text-sm">
        <Link to="/recover" className="text-muted hover:text-ink">
          {t("login.forgot")}
        </Link>
      </p>
      <div className="mt-6">
        <Button look="secondary" onClick={() => void store.logOut()}>
          {t("session.logOut")}
        </Button>
      </div>
    </Page>
  );
}
