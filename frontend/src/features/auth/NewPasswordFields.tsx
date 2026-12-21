import { useLayoutEffect, useRef, useState } from "react";
import { PasswordField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { FormError } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { PasswordChecker, type PasswordProblem } from "./passwordCheck";

type Verdict = PasswordProblem | "good";

/** Throws the reason if the password cannot be used. */
export type CheckNewPassword = (password: string, repeated: string) => Promise<void>;

/** Keeps a checker ready for as long as the form is open, because loading it takes a while. */
export function useNewPassword(email: string) {
  const checker = useRef<PasswordChecker | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);

  // Not useEffect, which runs only after the form can already be used.
  useLayoutEffect(() => {
    const started = new PasswordChecker(email);
    checker.current = started;
    return () => {
      started.close();
    };
  }, [email]);

  const judge = async (password: string): Promise<Verdict> => {
    if (!checker.current) throw new Error("The password checker is not running.");
    return (await checker.current.check(password)) ?? "good";
  };

  const check: CheckNewPassword = async (password, repeated) => {
    const result = await judge(password);
    setVerdict(result);
    if (result !== "good") throw new FormError(`newPassword.${result}`);
    if (password !== repeated) throw new FormError("newPassword.mismatch");
  };

  const onType = (password: string) => {
    // A failure shows up when the form is sent.
    judge(password).then(setVerdict, () => undefined);
  };

  return { check, onType, verdict };
}

export function NewPasswordFields({
  onType,
  verdict,
  label = "field.masterPassword",
  repeatLabel = "newPassword.repeat",
  autoFocus = true,
}: Pick<ReturnType<typeof useNewPassword>, "onType" | "verdict"> & {
  label?: MessageKey;
  repeatLabel?: MessageKey;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <PasswordField
        name="password"
        label={t(label)}
        autoComplete="new-password"
        autoFocus={autoFocus}
        onChange={(event) => {
          onType(event.target.value);
        }}
        hint={
          <span role="status" className={verdict === "good" ? "text-ok" : undefined}>
            {t(verdict ? `newPassword.${verdict}` : "newPassword.hint")}
          </span>
        }
      />
      <PasswordField
        name="repeated"
        label={t(repeatLabel)}
        autoComplete="new-password"
      />
    </>
  );
}
