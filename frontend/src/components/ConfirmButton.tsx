import { useId, useState } from "react";
import { useI18n } from "../i18n/context";
import { errorText } from "../i18n/errors";
import type { MessageKey } from "../i18n/messages";
import { Button } from "./Button";

interface Props {
  label: MessageKey;
  /** Asked before anything happens. */
  question: string;
  yes: MessageKey;
  /** The error is explained below the button if this fails. */
  onConfirm: () => Promise<void>;
  explain?: (error: unknown) => MessageKey;
}

/** A button that asks before it does something that is hard to undo. */
export function ConfirmButton({ label, question, yes, onConfirm, explain = errorText }: Props) {
  const { t } = useI18n();
  const questionId = useId();
  const [asking, setAsking] = useState(false);
  // The buttons that a keyboard was on disappear, so the focus is moved to the one that replaces
  // them: Cancel when the question opens, the first button again when it closes.
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const close = () => {
    setAsking(false);
    setAnswered(true);
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (caught) {
      setError(explain(caught));
    } finally {
      setBusy(false);
      close();
    }
  };

  return (
    <div>
      {asking ? (
        <div role="group" aria-labelledby={questionId} className="space-y-3">
          <p id={questionId}>{question}</p>
          <div className="flex flex-wrap gap-3">
            <Button look="danger" aria-disabled={busy} onClick={() => void confirm()}>
              {t(busy ? "form.busy" : yes)}
            </Button>
            <Button look="secondary" autoFocus onClick={close}>
              {t("action.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          look="secondary"
          autoFocus={answered}
          onClick={() => {
            setAsking(true);
          }}
        >
          {t(label)}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {t(error)}
        </p>
      )}
    </div>
  );
}
