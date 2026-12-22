import { useState } from "react";
import { createInvite, type Invite } from "../../api/account";
import { CopyButton } from "../../components/CopyButton";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { BackLink } from "../vault/BackLink";

export function InvitePage() {
  const { t, language } = useI18n();
  const [invite, setInvite] = useState<Invite | null>(null);
  return (
    <Page title={t("invite.title")}>
      <p className="mt-2 text-muted">{t("invite.text")}</p>
      <Form
        submit="invite.submit"
        onSubmit={async (field) => {
          setInvite(null);
          setInvite(await createInvite(field("email")));
        }}
      >
        <TextField name="email" type="email" label={t("field.email")} autoComplete="off" required />
      </Form>
      {invite && (
        <div role="status" className="mt-6 space-y-3">
          <p>
            {t("invite.ready", {
              email: invite.email,
              date: new Date(invite.expires_at).toLocaleString(language, {
                dateStyle: "long",
                timeStyle: "short",
              }),
            })}
          </p>
          <p className="rounded-md border border-line bg-surface p-4 font-mono text-sm break-all select-all">
            {invite.link}
          </p>
          <CopyButton key={invite.link} text={invite.link} />
        </div>
      )}
      <BackLink to="/admin" label="admin.back" />
    </Page>
  );
}
