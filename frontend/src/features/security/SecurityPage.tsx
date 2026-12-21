import type { ReactNode } from "react";
import { ButtonLink } from "../../components/Button";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { BackLink } from "../vault/BackLink";

export function SecurityPage() {
  const { t } = useI18n();
  return (
    <Page title={t("security.title")}>
      <div className="mt-6 divide-y divide-line border-y border-line">
        <Section title={t("field.masterPassword")} text={t("security.password.text")}>
          <ButtonLink to="/security/password" look="secondary" size="small">
            {t("security.password.open")}
          </ButtonLink>
        </Section>
        <Section title={t("field.recoveryKey")} text={t("security.recoveryKey.text")}>
          <ButtonLink to="/security/recovery-key" look="secondary" size="small">
            {t("security.recoveryKey.open")}
          </ButtonLink>
        </Section>
        <Section title={t("sessions.title")} text={t("security.sessions.text")}>
          <ButtonLink to="/security/sessions" look="secondary" size="small">
            {t("security.sessions.open")}
          </ButtonLink>
        </Section>
        <Section title={t("history.title")} text={t("security.history.text")}>
          <ButtonLink to="/security/history" look="secondary" size="small">
            {t("security.history.open")}
          </ButtonLink>
        </Section>
      </div>
      <BackLink />
    </Page>
  );
}

function Section({
  title,
  text,
  children,
}: {
  title: string;
  text: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-wrap items-center gap-3 py-4">
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">{title}</h2>
        <p className="text-sm text-muted">{text}</p>
      </div>
      {children}
    </section>
  );
}
