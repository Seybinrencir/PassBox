import { useState } from "react";
import { Link } from "react-router";
import type { Account, RegistrationMode } from "../../api/account";
import { changeSettings, getSettings, type InstanceSettings } from "../../api/admin";
import { BackLink } from "../../components/BackLink";
import { Form } from "../../components/Form";
import { Loading } from "../../components/Loading";
import { Page } from "../../components/Page";
import { ChoiceField } from "../../components/TextField";
import { useLoad } from "../../components/useLoad";
import { useI18n } from "../../i18n/context";

const modes: RegistrationMode[] = ["invite", "public", "closed"];

export function SettingsPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const [state, reload, update] = useLoad(getSettings);
  return (
    <Page title={t("settings.title")}>
      <Loading state={state} onRetry={reload}>
        {(settings) => (
          <SettingsForm
            settings={settings}
            hasTwoFactor={account.two_factor !== null}
            onChanged={(changed) => {
              update(() => changed);
            }}
          />
        )}
      </Loading>
      <BackLink to="/admin" label="admin.back" />
    </Page>
  );
}

function SettingsForm({
  settings,
  hasTwoFactor,
  onChanged,
}: {
  settings: InstanceSettings;
  /** The admin's own. They have to use it before they can ask it of everyone. */
  hasTwoFactor: boolean;
  onChanged: (settings: InstanceSettings) => void;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(settings);
  const [saved, setSaved] = useState(false);
  const choose = (changes: Partial<InstanceSettings>) => {
    setChosen({ ...chosen, ...changes });
    // What is chosen now has not been saved yet.
    setSaved(false);
  };
  const { registration_mode, require_2fa } = chosen;
  return (
    <>
      <Form
        submit="settings.save"
        onSubmit={async () => {
          setSaved(false);
          // The rest may be older than what another admin has chosen meanwhile.
          const current = await changeSettings({
            ...(registration_mode !== settings.registration_mode && { registration_mode }),
            ...(require_2fa !== settings.require_2fa && { require_2fa }),
          });
          onChanged(current);
          setChosen(current);
          setSaved(true);
        }}
      >
        <div className="space-y-8">
          <fieldset className="space-y-4">
            <legend className="mb-3 font-medium">{t("settings.registration")}</legend>
            {modes.map((mode) => {
              // It can still be chosen if the email settings were removed from the server later.
              const impossible = mode === "public" && !settings.email;
              return (
                <ChoiceField
                  key={mode}
                  type="radio"
                  name="registration_mode"
                  value={mode}
                  checked={registration_mode === mode}
                  onChange={() => {
                    choose({ registration_mode: mode });
                  }}
                  disabled={impossible && settings.registration_mode !== mode}
                  label={t(`settings.${mode}`)}
                  hint={t(impossible ? "settings.publicNeedsEmail" : `settings.${mode}Text`)}
                />
              );
            })}
          </fieldset>
          <fieldset>
            <legend className="mb-3 font-medium">{t("twoFactor.title")}</legend>
            <ChoiceField
              type="checkbox"
              name="require_2fa"
              checked={require_2fa}
              onChange={() => {
                choose({ require_2fa: !require_2fa });
              }}
              disabled={!hasTwoFactor}
              label={t("settings.require2fa")}
              hint={
                hasTwoFactor ? (
                  t("settings.require2faText")
                ) : (
                  <>
                    {t("settings.require2faNeedsOwn")}{" "}
                    <Link
                      to="/security/two-factor"
                      className="text-accent hover:text-accent-strong"
                    >
                      {t("security.twoFactor.setUp")}
                    </Link>
                  </>
                )
              }
            />
          </fieldset>
        </div>
      </Form>
      <p role="status" className="mt-4 text-sm text-ok">
        {saved && t("settings.saved")}
      </p>
    </>
  );
}
