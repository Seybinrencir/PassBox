import { Button } from "../../components/Button";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "./sessionContext";

/** After the right Master Password, when 2FA is on. The vault opens only after the code. */
export function TwoFactorLoginPage({ email }: { email: string }) {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <Page title={t("twoFactor.title")}>
      <p className="mt-2 text-muted">{t("login.codeText", { email })}</p>
      <Form
        submit="login.submit"
        onSubmit={(field) => store.sendCode(field("code"))}
        actions={
          <Button
            look="secondary"
            onClick={() => {
              store.cancelLogin();
            }}
          >
            {t("action.cancel")}
          </Button>
        }
      >
        {/* Not numeric only: a backup code has letters too. */}
        <TextField
          name="code"
          label={t("login.code")}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          required
          autoFocus
        />
      </Form>
    </Page>
  );
}
