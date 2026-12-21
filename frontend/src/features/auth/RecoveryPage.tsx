import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { CryptoError } from "../../crypto/error";
import { openVault } from "../../crypto/keys";
import type { Kek } from "../../crypto/primitives";
import { readRecoveryKey } from "../../crypto/recovery";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { NewPasswordFields, useNewPassword } from "./NewPasswordFields";
import { prepareRecovery, type PreparedRecovery } from "./recovery";
import { RecoveryKeyText } from "./RecoveryKeyText";
import { useSessionStore } from "./sessionContext";

/** The vault that the Recovery Key opened, and the KEK derived from that key. */
interface Opened {
  email: string;
  vault: api.Vault;
  kek: Kek;
}

type Step =
  | { name: "email" }
  | { name: "key"; email: string; verification: string | null; sentAgain: boolean }
  | { name: "twoFactor"; proof: api.RecoveryProof; kek: Kek }
  | { name: "password"; opened: Opened }
  | { name: "save"; prepared: PreparedRecovery };

function explainProof(error: unknown): MessageKey {
  if (error instanceof ApiError && error.code === "invalid_credentials") return "recover.wrongKey";
  // The server has checked the Recovery Key, so its copy of the VEK is what does not open.
  if (error instanceof CryptoError && error.code === "decrypt") return "recover.damaged";
  return errorText(error);
}

/** Nothing changes on the server until the user has saved the new Recovery Key. */
export function RecoveryPage() {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>({ name: "email" });

  const check = async (proof: api.RecoveryProof, kek: Kek) => {
    const vault = await api.verifyRecovery(proof);
    if (!vault) {
      setStep({ name: "twoFactor", proof, kek });
      return;
    }
    await openVault(vault.id, vault.key, kek);
    setStep({ name: "password", opened: { email: proof.email, vault, kek } });
  };

  switch (step.name) {
    case "email":
      return (
        <Recovery title="recover.title">
          <p className="mt-2 text-muted">{t("recover.text")}</p>
          <Form
            submit="register.next"
            onSubmit={async (field) => {
              const email = field("email");
              const verification = await api.startRecovery(email);
              setStep({ name: "key", email, verification, sentAgain: false });
            }}
          >
            <TextField
              name="email"
              type="email"
              label={t("field.email")}
              autoComplete="username"
              required
              autoFocus
            />
          </Form>
        </Recovery>
      );
    case "key": {
      const { email, verification } = step;
      return (
        <Recovery title="recover.title">
          {verification && (
            <p role="status" className="mt-2 text-muted">
              {t(step.sentAgain ? "code.sentAgain" : "recover.codeSent", { email })}
            </p>
          )}
          <p className="mt-2 text-muted">{t("recover.keyText")}</p>
          <Form
            submit="register.next"
            explain={explainProof}
            onSubmit={async (field) => {
              const { authKey, kek } = await readRecoveryKey(field("recoveryKey"));
              const code = field("code");
              const proof = { email, recovery_auth_key: authKey, verification, code };
              await check({ ...proof, two_factor_code: "" }, kek);
            }}
          >
            {verification && (
              <TextField
                name="code"
                label={t("code.label")}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
              />
            )}
            <TextField
              name="recoveryKey"
              label={t("field.recoveryKey")}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              autoFocus={!verification}
            />
          </Form>
          {verification && (
            <Form
              submit="code.again"
              look="secondary"
              onSubmit={async () => {
                const again = await api.startRecovery(email);
                setStep({ name: "key", email, verification: again, sentAgain: true });
              }}
            />
          )}
        </Recovery>
      );
    }
    case "twoFactor":
      return (
        <Recovery title="twoFactor.title">
          <p className="mt-2 text-muted">{t("recover.twoFactor")}</p>
          <Form
            submit="register.next"
            explain={explainProof}
            onSubmit={(field) =>
              check({ ...step.proof, two_factor_code: field("twoFactorCode") }, step.kek)
            }
          >
            {/* Not numeric only: a backup code has letters too. */}
            <TextField
              name="twoFactorCode"
              label={t("login.code")}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              required
              autoFocus
            />
          </Form>
        </Recovery>
      );
    case "password":
      return (
        <NewPassword
          opened={step.opened}
          onPrepared={(prepared) => {
            setStep({ name: "save", prepared });
          }}
        />
      );
    case "save":
      return <NewRecoveryKey prepared={step.prepared} />;
  }
}

function Recovery({ title, children }: { title: MessageKey; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Page title={t(title)}>
      {children}
      <p className="mt-6 text-sm">
        <Link to="/" className="text-muted hover:text-ink">
          {t("recover.back")}
        </Link>
      </p>
    </Page>
  );
}

function NewPassword({
  opened,
  onPrepared,
}: {
  opened: Opened;
  onPrepared: (prepared: PreparedRecovery) => void;
}) {
  const { t } = useI18n();
  const newPassword = useNewPassword(opened.email);
  return (
    <Recovery title="recover.passwordTitle">
      <p className="mt-2 text-muted">{t("recover.passwordText")}</p>
      <Form
        submit="register.next"
        onSubmit={async (field) => {
          const password = field("password");
          await newPassword.check(password, field("repeated"));
          onPrepared(await prepareRecovery(opened.vault, opened.kek, password));
        }}
      >
        <NewPasswordFields
          label="changePassword.new"
          repeatLabel="changePassword.repeat"
          onType={newPassword.onType}
          verdict={newPassword.verdict}
        />
      </Form>
    </Recovery>
  );
}

function NewRecoveryKey({ prepared }: { prepared: PreparedRecovery }) {
  const { t } = useI18n();
  const store = useSessionStore();
  const navigate = useNavigate();
  return (
    <Recovery title="recoveryKey.saveTitle">
      <p className="mt-2 text-muted">{t("recovery.text")}</p>
      <RecoveryKeyText text={prepared.recoveryKey} />
      <p className="mt-4 text-muted">{t("recover.saveText")}</p>
      <Form
        submit="recover.submit"
        onSubmit={async () => {
          await api.completeRecovery(prepared.keys);
          await store.recovered(prepared.vault);
          await navigate("/");
        }}
      >
        <label className="flex items-center gap-3">
          <input type="checkbox" required className="size-5 accent-accent" />
          {t("recoveryKey.saved")}
        </label>
      </Form>
    </Recovery>
  );
}
