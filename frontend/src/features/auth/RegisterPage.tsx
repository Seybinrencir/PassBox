import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { CopyButton } from "../../components/CopyButton";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { prepareAccount, type PreparedAccount } from "./newAccount";
import { NewPasswordFields, useNewPassword } from "./NewPasswordFields";
import { useSessionStore } from "./sessionContext";

export function RegisterPage() {
  const { hash } = useLocation();
  // The key starts from the beginning if another link is opened in the same tab.
  return <Invitation key={hash} invite={hash.slice(1)} />;
}

function Invitation({ invite }: { invite: string }) {
  const { t } = useI18n();
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  useEffect(() => {
    api.getInvitedEmail(invite).then(setEmail, (caught: unknown) => {
      // A link that was cut off does not even look like an invite to the server.
      const broken = caught instanceof ApiError && caught.status === 400;
      setError(broken ? "error.invite_invalid" : errorText(caught));
    });
  }, [invite]);

  if (email) return <Registration invite={invite} email={email} />;
  if (!error) return null;
  return (
    <Page title={t("register.title")}>
      <p role="alert" className="mt-4 text-danger">
        {t(error)}
      </p>
    </Page>
  );
}

/** Password, Recovery Key and, if PassBox can send email, the code. */
function Registration({ invite, email }: { invite: string; email: string }) {
  const { t } = useI18n();
  const store = useSessionStore();
  const navigate = useNavigate();
  const newPassword = useNewPassword(email);
  const [prepared, setPrepared] = useState<(PreparedAccount & { password: string }) | null>(null);
  const [verification, setVerification] = useState<string | null>(null);
  const [sentAgain, setSentAgain] = useState(false);

  if (!prepared) {
    return (
      <Page title={t("register.title")}>
        <p className="mt-2 text-muted">{t("register.text", { email })}</p>
        <Form
          submit="register.next"
          onSubmit={async (field) => {
            const password = field("password");
            await newPassword.check(password, field("repeated"));
            setPrepared({ password, ...(await prepareAccount(password)) });
          }}
        >
          <NewPasswordFields onType={newPassword.onType} verdict={newPassword.verdict} />
          <p className="text-sm text-muted">{t("register.noReset")}</p>
        </Form>
      </Page>
    );
  }

  const finish = async () => {
    try {
      await store.logIn(email, prepared.password);
    } catch {
      // The account exists, so the user can log in on the next page.
    }
    await navigate("/");
  };

  const register = async () => {
    const pending = await api.register(invite, prepared.data);
    if (pending) setVerification(pending);
    else await finish();
  };

  if (!verification) {
    return (
      <Page title={t("recovery.title")}>
        <p className="mt-2 text-muted">{t("recovery.text")}</p>
        <p className="my-5 rounded-md border border-line bg-surface p-4 font-mono leading-relaxed select-all">
          {prepared.recoveryKey}
        </p>
        <CopyButton text={prepared.recoveryKey} />
        <Form submit="register.submit" onSubmit={register}>
          <label className="flex items-center gap-3">
            <input type="checkbox" required className="size-5 accent-accent" />
            {t("recovery.saved")}
          </label>
        </Form>
      </Page>
    );
  }

  return (
    <Page title={t("code.title")}>
      <p role="status" className="mt-2 text-muted">
        {t(sentAgain ? "code.sentAgain" : "code.text", { email })}
      </p>
      {/* The key clears the digits and the error of the previous code. */}
      <Form
        key={verification}
        submit="code.submit"
        onSubmit={async (field) => {
          await api.verifyEmail(verification, field("code"));
          await finish();
        }}
      >
        <TextField
          name="code"
          label={t("code.label")}
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          autoFocus
        />
      </Form>
      <Form
        submit="code.again"
        look="secondary"
        onSubmit={async () => {
          await register();
          setSentAgain(true);
        }}
      />
    </Page>
  );
}
