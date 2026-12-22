import { ButtonLink } from "../../components/Button";
import { Page } from "../../components/Page";
import { Section } from "../../components/Section";
import { useI18n } from "../../i18n/context";
import { BackLink } from "../../components/BackLink";

export function AdminPage() {
  const { t } = useI18n();
  return (
    <Page title={t("admin.title")}>
      <p className="mt-2 text-muted">{t("admin.text")}</p>
      <div className="mt-6 divide-y divide-line border-y border-line">
        <Section title={t("users.title")} text={t("admin.users.text")}>
          <ButtonLink to="/admin/users" look="secondary" size="small">
            {t("admin.users.open")}
          </ButtonLink>
        </Section>
        <Section title={t("invites.title")} text={t("admin.invites.text")}>
          <ButtonLink to="/admin/invites" look="secondary" size="small">
            {t("admin.invites.open")}
          </ButtonLink>
        </Section>
        <Section title={t("settings.title")} text={t("admin.settings.text")}>
          <ButtonLink to="/admin/settings" look="secondary" size="small">
            {t("admin.settings.open")}
          </ButtonLink>
        </Section>
        <Section title={t("system.title")} text={t("admin.system.text")}>
          <ButtonLink to="/admin/system" look="secondary" size="small">
            {t("admin.system.open")}
          </ButtonLink>
        </Section>
      </div>
      <BackLink />
    </Page>
  );
}
