import { Link } from "react-router";
import { useI18n } from "../../i18n/context";
import type { MessageKey } from "../../i18n/messages";

export function BackLink({ to = "/", label = "vault.back" }: { to?: string; label?: MessageKey }) {
  const { t } = useI18n();
  return (
    <p className="mt-10 text-sm">
      <Link to={to} className="text-accent hover:text-accent-strong">
        ← {t(label)}
      </Link>
    </p>
  );
}
