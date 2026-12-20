import type { Account } from "../../api/account";
import { Button } from "../../components/Button";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { InviteForm } from "../admin/InviteForm";
import { useSessionStore } from "../auth/sessionContext";

export function VaultPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <Page title={t("vault.title")}>
      <p className="mt-2 text-muted">{account.email}</p>
      <p className="mt-6">{t("vault.empty")}</p>
      <div className="mt-6 flex gap-3">
        <Button
          look="secondary"
          onClick={() => {
            store.lock();
          }}
        >
          {t("session.lock")}
        </Button>
        <Button look="secondary" onClick={() => void store.logOut()}>
          {t("session.logOut")}
        </Button>
      </div>
      {account.is_admin && <InviteForm />}
    </Page>
  );
}
