import { useState, type ReactNode } from "react";
import { ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import { errorText } from "../i18n/errors";
import type { MessageKey } from "../i18n/messages";
import { Button } from "./Button";

interface Props {
  children: ReactNode;
  label: MessageKey;
  /** The same button for screen readers, which hear it without the rest of the row. */
  name: string;
  /** Without it, the row has no button. */
  onClose: (() => Promise<void>) | null;
  onClosed: () => void;
  /** It had ended by itself before the click. */
  onGone?: () => void;
}

/** A row about something that the user can end with one click, such as a session or an invite. */
export function ClosableRow({
  children,
  label,
  name,
  onClose,
  onClosed,
  onGone = onClosed,
}: Props) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const close = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      onClosed();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) onGone();
      else setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        {children}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {t(error)}
          </p>
        )}
      </div>
      {onClose && (
        <Button
          look="secondary"
          size="small"
          aria-label={name}
          aria-disabled={busy}
          onClick={() => void close(onClose)}
        >
          {t(busy ? "form.busy" : label)}
        </Button>
      )}
    </li>
  );
}
