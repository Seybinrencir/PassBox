import { BackLink } from "../../components/BackLink";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";

export function ItemMissing() {
  const { t } = useI18n();
  return (
    <Page title={t("item.notFoundTitle")}>
      <p className="mt-4">{t("item.notFound")}</p>
      <BackLink />
    </Page>
  );
}
