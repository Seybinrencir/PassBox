import { useState, type ReactNode } from "react";
import { useI18n } from "../i18n/context";
import { errorText } from "../i18n/errors";
import type { MessageKey } from "../i18n/messages";
import { Button } from "./Button";

interface Props {
  /** Reads the fields by name. The form explains the error if this fails. */
  onSubmit: (field: (name: string) => string) => Promise<void>;
  submit: MessageKey;
  look?: "primary" | "secondary";
  explain?: (error: unknown) => MessageKey;
  /** Said after the text of the error. */
  detail?: ReactNode;
  /** Buttons next to the submit button. */
  actions?: ReactNode;
  children?: ReactNode;
}

export function Form({
  onSubmit,
  submit,
  look = "primary",
  explain = errorText,
  detail,
  actions,
  children,
}: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const send = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await onSubmit((name) => {
        const value = data.get(name);
        return typeof value === "string" ? value : "";
      });
    } catch (caught) {
      setError(explain(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-6 space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void send(event.currentTarget);
      }}
    >
      {children}
      {error && (
        <p role="alert" className="text-danger">
          {t(error)}
          {detail && <> {detail}</>}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {/* Not `disabled`: the button would lose the keyboard focus while the form is sent. */}
        <Button type="submit" look={look} aria-disabled={busy}>
          {t(busy ? "form.busy" : submit)}
        </Button>
        {actions}
      </div>
    </form>
  );
}
