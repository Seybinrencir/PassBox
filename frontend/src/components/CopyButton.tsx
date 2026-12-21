import { useEffect, useState } from "react";
import { useI18n } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Button } from "./Button";
import { clipboardLifetime, copySecret } from "./clipboard";

interface Props {
  text: string;
  label?: MessageKey;
  /** Names the field for screen readers, when several fields have a copy button. */
  field?: string;
  size?: "normal" | "small";
}

/** Everything that PassBox copies is a secret or a link to one, so it leaves the clipboard. */
export function CopyButton({ text, label = "copy.action", field, size = "normal" }: Props) {
  const { t } = useI18n();
  const [result, setResult] = useState<"done" | "failed" | null>(null);

  useEffect(() => {
    if (result !== "done") return;
    // The clipboard is empty by then, "copied" would no longer be true.
    const timer = setTimeout(() => {
      setResult(null);
    }, clipboardLifetime);
    return () => {
      clearTimeout(timer);
    };
  }, [result]);

  const copy = async () => {
    setResult(null);
    try {
      await copySecret(text);
      setResult("done");
    } catch {
      setResult("failed");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        look="secondary"
        size={size}
        aria-label={field === undefined ? undefined : t("copy.field", { field })}
        onClick={() => void copy()}
      >
        {t(label)}
      </Button>
      <span role="status" className="text-sm text-muted">
        {result && t(`copy.${result}`)}
      </span>
    </div>
  );
}
