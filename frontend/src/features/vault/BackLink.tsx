import { Link } from "react-router";
import { useI18n } from "../../i18n/context";

export function BackLink() {
  const { t } = useI18n();
  return (
    <p className="mt-10 text-sm">
      <Link to="/" className="text-accent hover:text-accent-strong">
        ← {t("vault.back")}
      </Link>
    </p>
  );
}
