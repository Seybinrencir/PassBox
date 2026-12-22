import { Button } from "../../components/Button";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "../auth/sessionContext";
import { TwoFactorSetup } from "./TwoFactorSetup";

/** Comes before the vault if 2FA is mandatory and the user does not have it yet. */
export function MandatoryTwoFactorPage({ email }: { email: string }) {
  const { t } = useI18n();
  const store = useSessionStore();
  return (
    <TwoFactorSetup
      text={t("twoFactor.mandatory", { email })}
      start={(password) => store.startTwoFactorSetup(password)}
      finish={() => store.finishTwoFactorSetup()}
      footer={
        <div className="mt-6">
          <Button look="secondary" onClick={() => void store.logOut()}>
            {t("session.logOut")}
          </Button>
        </div>
      }
    />
  );
}
