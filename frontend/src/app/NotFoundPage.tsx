import { Link } from "react-router";

import { useI18n } from "../i18n/context";

export function NotFoundPage() {
  const { t } = useI18n();

  return (
    <>
      <h1 className="text-2xl font-semibold">{t("notFound.title")}</h1>
      <Link to="/" className="mt-4 inline-block text-accent underline underline-offset-4">
        {t("notFound.back")}
      </Link>
    </>
  );
}
