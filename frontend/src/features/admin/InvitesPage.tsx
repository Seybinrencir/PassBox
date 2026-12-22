import { useState } from "react";
import {
  cancelInvite,
  createInvite,
  listInvites,
  type Invite,
  type NewInvite,
} from "../../api/admin";
import { Badge } from "../../components/Badge";
import { ClosableRow } from "../../components/ClosableRow";
import { CopyButton } from "../../components/CopyButton";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { useDescribe } from "../../components/device";
import { Loading } from "../../components/Loading";
import { useLoad } from "../../components/useLoad";
import { BackLink } from "../../components/BackLink";

export function InvitesPage() {
  const { t } = useI18n();
  const [state, reload] = useLoad(listInvites);
  const [created, setCreated] = useState<NewInvite | null>(null);
  const [ended, setEnded] = useState<{ text: MessageKey; email: string } | null>(null);

  const end = (invite: Invite, text: MessageKey) => {
    // Its link is of no use to anyone any more.
    if (created?.id === invite.id) setCreated(null);
    setEnded({ text, email: invite.email });
    reload();
  };

  return (
    <Page title={t("invites.title")}>
      <p className="mt-2 text-muted">{t("invites.text")}</p>
      <Form
        submit="invite.submit"
        explain={(error) => {
          const text = errorText(error);
          // The general text sends people to their admin, who is the one reading this.
          return text === "error.registration_closed" ? "invites.closed" : text;
        }}
        onSubmit={async (field) => {
          setCreated(null);
          setEnded(null);
          setCreated(await createInvite(field("email")));
          reload();
        }}
      >
        <TextField name="email" type="email" label={t("field.email")} autoComplete="off" required />
      </Form>
      {created && <CreatedInvite invite={created} />}

      <h2 className="mt-10 text-lg font-semibold">{t("invites.open")}</h2>
      <Loading state={state} onRetry={reload}>
        {(invites) =>
          invites.length === 0 ? (
            <p className="mt-2 text-muted">{t("invites.none")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-surface">
              {invites.map((invite) => (
                <InviteRow
                  key={invite.id}
                  invite={invite}
                  onCancelled={() => {
                    end(invite, "invites.cancelled");
                  }}
                  // Someone may have registered with it, so this does not say that it was cancelled.
                  onGone={() => {
                    end(invite, "invites.gone");
                  }}
                />
              ))}
            </ul>
          )
        }
      </Loading>
      <p role="status" className="mt-4 text-sm text-muted">
        {ended && t(ended.text, { email: ended.email })}
      </p>
      <BackLink to="/admin" label="admin.back" />
    </Page>
  );
}

function CreatedInvite({ invite }: { invite: NewInvite }) {
  const { t } = useI18n();
  const describe = useDescribe();
  return (
    <div role="status" className="mt-6 space-y-3">
      <p>
        {t("invite.ready", { email: invite.email, date: describe.time(invite.expires_at) })}{" "}
        {t(invite.emailed ? "invite.emailed" : "invite.passOn")}
      </p>
      <p className="rounded-md border border-line bg-surface p-4 font-mono text-sm break-all select-all">
        {invite.link}
      </p>
      <CopyButton key={invite.link} text={invite.link} />
    </div>
  );
}

function InviteRow({
  invite,
  onCancelled,
  onGone,
}: {
  invite: Invite;
  onCancelled: () => void;
  onGone: () => void;
}) {
  const { t } = useI18n();
  const describe = useDescribe();
  return (
    <ClosableRow
      label="invites.cancel"
      name={t("invites.cancelNamed", { email: invite.email })}
      onClose={() => cancelInvite(invite.id)}
      onClosed={onCancelled}
      onGone={onGone}
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
        <span className="min-w-0 break-all">{invite.email}</span>
        {invite.is_admin && <Badge>{t("users.admin")}</Badge>}
      </p>
      <p className="text-sm text-muted">
        {t("invites.expires", { date: describe.time(invite.expires_at) })}
      </p>
    </ClosableRow>
  );
}
