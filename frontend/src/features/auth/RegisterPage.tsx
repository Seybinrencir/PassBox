import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { Button } from "../../components/Button";
import { Form } from "../../components/Form";
import { Loading } from "../../components/Loading";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useLoad } from "../../components/useLoad";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { prepareAccount, type PreparedAccount } from "./newAccount";
import { NewPasswordFields, useNewPassword } from "./NewPasswordFields";
import { RecoveryKeyText } from "./RecoveryKeyText";
import { useSessionStore } from "./sessionContext";

export function RegisterPage() {
  const { hash } = useLocation();
  const invite = hash.slice(1);
  // The key starts from the beginning if another link is opened in the same tab.
  return invite ? <Invitation key={invite} invite={invite} /> : <WithoutInvite />;
}

/** In public mode, users type their own address. Otherwise the page says how to get an account. */
function WithoutInvite() {
  const { t } = useI18n();
  const [state, reload] = useLoad(api.getRegistrationMode);
  const [email, setEmail] = useState("");
  const [chosen, setChosen] = useState(false);
  if (chosen) {
    return (
      <Registration
        who={{ email }}
        email={email}
        onOtherAddress={() => {
          setChosen(false);
        }}
      />
    );
  }
  return (
    <Page title={t("register.title")}>
      <Loading state={state} onRetry={reload}>
        {(mode) =>
          mode === "public" ? (
            <Form
              submit="register.next"
              onSubmit={async (field) => {
                // The server refuses an address that is not one here already. Otherwise it would do
                // so only at the end, after the user has saved the Recovery Key.
                await api.getKdfSettings(field("email"));
                setEmail(field("email"));
                setChosen(true);
              }}
            >
              <TextField
                name="email"
                type="email"
                label={t("field.email")}
                hint={t("register.emailHint")}
                defaultValue={email}
                autoComplete="username"
                required
                autoFocus
              />
            </Form>
          ) : (
            <p className="mt-4">
              {t(mode === "closed" ? "error.registration_closed" : "register.needsInvite")}
            </p>
          )
        }
      </Loading>
    </Page>
  );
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

  if (email) return <Registration who={{ invite }} email={email} />;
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
function Registration({
  who,
  email,
  onOtherAddress,
}: {
  who: api.Registrant;
  email: string;
  /** Goes back to the address, if the user has typed it. */
  onOtherAddress?: () => void;
}) {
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
          actions={
            onOtherAddress && (
              <Button look="secondary" onClick={onOtherAddress}>
                {t("register.otherAddress")}
              </Button>
            )
          }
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
    const pending = await api.register(who, prepared.data);
    if (pending) setVerification(pending);
    else await finish();
  };

  if (!verification) {
    return (
      <Page title={t("recovery.title")}>
        <p className="mt-2 text-muted">{t("recovery.text")}</p>
        <RecoveryKeyText text={prepared.recoveryKey} />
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
