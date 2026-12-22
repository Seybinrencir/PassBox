import { Button } from "./components/Button";
import { LockPage } from "./features/auth/LockPage";
import { LoginPage } from "./features/auth/LoginPage";
import { useSession, useSessionStore } from "./features/auth/sessionContext";
import { TwoFactorLoginPage } from "./features/auth/TwoFactorLoginPage";
import { MandatoryTwoFactorPage } from "./features/security/MandatoryTwoFactorPage";
import { VaultPage } from "./features/vault/VaultPage";
import { useI18n } from "./i18n/context";

/** The vault, or what is missing to open it. */
export function Home() {
  const session = useSession();
  switch (session.status) {
    case "loading":
      return null;
    case "unreachable":
      return <Unreachable />;
    case "loggedOut":
      return <LoginPage />;
    case "twoFactor":
      return <TwoFactorLoginPage email={session.email} />;
    case "twoFactorSetup":
      return <MandatoryTwoFactorPage email={session.account.email} />;
    case "locked":
      return <LockPage email={session.account.email} />;
    case "unlocked":
      return <VaultPage account={session.account} vault={session.vault} />;
  }
}

function Unreachable() {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <div role="alert" className="space-y-4">
      <p>{t("error.network")}</p>
      <Button onClick={() => void store.refresh()}>{t("action.retry")}</Button>
    </div>
  );
}
