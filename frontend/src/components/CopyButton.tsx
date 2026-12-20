import { useState } from "react";
import { useI18n } from "../i18n/context";
import { Button } from "./Button";

export function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState<"done" | "failed" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult("done");
    } catch {
      setResult("failed");
    }
  };

  return (
    <div className="flex items-center gap-3">
      <Button look="secondary" onClick={() => void copy()}>
        {t("copy.action")}
      </Button>
      <span role="status" className="text-sm text-muted">
        {result && t(`copy.${result}`)}
      </span>
    </div>
  );
}
