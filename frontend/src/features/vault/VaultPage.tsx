import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router";
import type { Account } from "../../api/account";
import { Button, ButtonLink } from "../../components/Button";
import type { UnlockedVault } from "../../crypto/keys";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import { AdminRoutes } from "../admin/AdminRoutes";
import { useSessionStore } from "../auth/sessionContext";
import { HistoryPage } from "../security/HistoryPage";
import { PasswordPage } from "../security/PasswordPage";
import { PasswordReportPage } from "../security/PasswordReportPage";
import { RecoveryKeyPage } from "../security/RecoveryKeyPage";
import { SecurityPage } from "../security/SecurityPage";
import { SessionsPage } from "../security/SessionsPage";
import { TwoFactorPage } from "../security/TwoFactorPage";
import { EditItem, NewItem, NewItemMenu } from "./ItemForm";
import { ItemList } from "./ItemList";
import { ItemView } from "./ItemView";
import { VaultContext, type ListView } from "./vaultContext";
import { VaultStore } from "./vaultStore";

export function VaultPage({ account, vault }: { account: Account; vault: UnlockedVault }) {
  const { t } = useI18n();
  // Created anew whenever the vault is unlocked, since locking takes this page away.
  const [store] = useState(() => new VaultStore(vault));
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [view, setView] = useState<ListView>({ query: "", filter: "all" });
  const navigate = useNavigate();

  useEffect(() => {
    void store.load();
  }, [store]);

  let content;
  switch (state.status) {
    case "loading":
      content = <p role="status">{t("vault.loading")}</p>;
      break;
    case "failed":
      content = (
        <div role="alert" className="space-y-4">
          <p>{t(errorText(state.error))}</p>
          <Button onClick={() => void store.load()}>{t("action.retry")}</Button>
        </div>
      );
      break;
    case "ready":
      content = (
        <Routes>
          <Route index element={<ItemList view={view} onViewChange={setView} />} />
          <Route path="new" element={<NewItemMenu />} />
          <Route path="new/:type" element={<NewItem />} />
          <Route
            path="items/:id"
            element={
              <ItemView
                onShowFolder={(folderId) => {
                  setView({ query: "", filter: folderId });
                  void navigate("/");
                }}
              />
            }
          />
          <Route path="items/:id/edit" element={<EditItem />} />
          <Route path="security" element={<SecurityPage account={account} />} />
          <Route path="security/password" element={<PasswordPage account={account} />} />
          <Route path="security/recovery-key" element={<RecoveryKeyPage account={account} />} />
          <Route path="security/passwords" element={<PasswordReportPage account={account} />} />
          <Route path="security/sessions" element={<SessionsPage />} />
          <Route path="security/two-factor" element={<TwoFactorPage account={account} />} />
          <Route path="security/history" element={<HistoryPage />} />
          {account.is_admin && <Route path="admin/*" element={<AdminRoutes account={account} />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      );
  }

  return (
    <VaultContext value={store}>
      <SessionBar account={account} />
      {content}
    </VaultContext>
  );
}

function SessionBar({ account }: { account: Account }) {
  const { t } = useI18n();
  const session = useSessionStore();
  return (
    <div className="mb-10 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
      <p className="min-w-0 truncate text-sm text-muted">{account.email}</p>
      <div className="flex flex-wrap gap-2">
        <ButtonLink to="/security" look="secondary" size="small">
          {t("security.title")}
        </ButtonLink>
        {account.is_admin && (
          <ButtonLink to="/admin" look="secondary" size="small">
            {t("admin.title")}
          </ButtonLink>
        )}
        <Button
          look="secondary"
          size="small"
          onClick={() => {
            session.lock();
          }}
        >
          {t("session.lock")}
        </Button>
        <Button look="secondary" size="small" onClick={() => void session.logOut()}>
          {t("session.logOut")}
        </Button>
      </div>
    </div>
  );
}
