import { useState } from "react";
import { changeSettings, getSettings, type InstanceSettings } from "../../api/admin";
import type { RegistrationMode } from "../../api/account";
import { BackLink } from "../../components/BackLink";
import { Form } from "../../components/Form";
import { Loading } from "../../components/Loading";
import { Page } from "../../components/Page";
import { RadioField } from "../../components/TextField";
import { useLoad } from "../../components/useLoad";
import { useI18n } from "../../i18n/context";

const modes: RegistrationMode[] = ["invite", "public", "closed"];

export function SettingsPage() {
  const { t } = useI18n();
  const [state, reload, update] = useLoad(getSettings);
  return (
    <Page title={t("settings.title")}>
      <Loading state={state} onRetry={reload}>
        {(settings) => (
          <SettingsForm
            settings={settings}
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
  onChanged,
}: {
  settings: InstanceSettings;
  onChanged: (settings: InstanceSettings) => void;
}) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(false);
  return (
    <>
      <Form
        submit="settings.save"
        onSubmit={async (field) => {
          setSaved(false);
          const mode = field("registration_mode") as RegistrationMode;
          onChanged(await changeSettings({ registration_mode: mode }));
          setSaved(true);
        }}
      >
        <fieldset
          className="space-y-4"
          onChange={() => {
            // What is chosen now has not been saved yet.
            setSaved(false);
          }}
        >
          <legend className="mb-3 font-medium">{t("settings.registration")}</legend>
          {modes.map((mode) => {
            // It can still be chosen if the email settings were removed from the server later.
            const impossible = mode === "public" && !settings.email;
            return (
              <RadioField
                key={mode}
                name="registration_mode"
                value={mode}
                defaultChecked={settings.registration_mode === mode}
                disabled={impossible && settings.registration_mode !== mode}
                label={t(`settings.${mode}`)}
                hint={t(impossible ? "settings.publicNeedsEmail" : `settings.${mode}Text`)}
              />
            );
          })}
        </fieldset>
      </Form>
      <p role="status" className="mt-4 text-sm text-ok">
        {saved && t("settings.saved")}
      </p>
    </>
  );
}
