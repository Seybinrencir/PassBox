import type { ReactNode } from "react";
import { changeUser, deleteUser, resetTwoFactor, type User } from "../../api/admin";
import { ApiError } from "../../api/client";
import { BackLink } from "../../components/BackLink";
import { ConfirmButton } from "../../components/ConfirmButton";
import { useDescribe } from "../../components/device";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { useSessionStore } from "../auth/sessionContext";
import { UserBadges } from "./UserBadges";

export function UserView({
  user,
  own,
  onChanged,
  onDeleted,
  onGone,
}: {
  user: User;
  /** The address of the admin who looks at the user. */
  own: string;
  onChanged: (id: string, changes: Partial<User>) => void;
  onDeleted: (user: User) => void;
  /** Another admin has deleted the account meanwhile. */
  onGone: () => void;
}) {
  const { t, language } = useI18n();
  const describe = useDescribe();
  const session = useSessionStore();
  const isOwn = user.email === own;
  const { email } = user;

  const act = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      onGone();
    }
  };
  const change = (changes: Parameters<typeof changeUser>[1]) =>
    act(async () => {
      onChanged(user.id, await changeUser(user.id, changes));
      // Admins who changed their own account may have lost the panel or their session.
      if (isOwn) await session.reloadAccount();
    });

  return (
    <Page title={email}>
      <p className="mt-2 flex flex-wrap items-center gap-2">
        <UserBadges user={user} own={own} />
      </p>
      <dl className="mt-6 divide-y divide-line border-y border-line">
        <Row label={t("user.created")}>{describe.time(user.created_at)}</Row>
        <Row label={t("user.lastLogin")}>
          {user.last_login_at ? describe.time(user.last_login_at) : t("user.never")}
        </Row>
        <Row label={t("user.items")}>{user.items.toLocaleString(language)}</Row>
        <Row label={t("twoFactor.title")}>{t(user.two_factor ? "user.on" : "user.off")}</Row>
      </dl>

      {user.two_factor && (
        <Part title={t("user.resetTitle")} text={t(isOwn ? "user.resetOwn" : "user.resetText")}>
          {!isOwn && (
            <ConfirmButton
              label="user.reset"
              question={t("user.resetConfirm", { email })}
              yes="user.resetYes"
              onConfirm={() =>
                act(async () => {
                  await resetTwoFactor(user.id);
                  onChanged(user.id, { two_factor: false });
                })
              }
            />
          )}
        </Part>
      )}
      <Part title={t("user.adminTitle")} text={t("user.adminText")}>
        <ConfirmButton
          label={user.is_admin ? "user.revoke" : "user.grant"}
          question={t(user.is_admin ? "user.revokeConfirm" : "user.grantConfirm", { email })}
          yes={user.is_admin ? "user.revokeYes" : "user.grantYes"}
          onConfirm={() => change({ is_admin: !user.is_admin })}
        />
      </Part>
      <Part
        title={t("user.accessTitle")}
        text={t(user.is_active ? "user.disableText" : "user.enableText")}
      >
        {user.is_active ? (
          <ConfirmButton
            label="user.disable"
            question={t("user.disableConfirm", { email })}
            yes="user.disableYes"
            onConfirm={() => change({ is_active: false })}
          />
        ) : (
          <Form
            submit="user.enable"
            look="secondary"
            onSubmit={() => change({ is_active: true })}
          />
        )}
      </Part>
      <Part title={t("user.deleteTitle")} text={t("user.deleteText")}>
        <ConfirmButton
          label="user.delete"
          question={t("user.deleteConfirm", { email })}
          yes="user.deleteYes"
          onConfirm={() =>
            act(async () => {
              await deleteUser(user.id);
              onDeleted(user);
              if (isOwn) await session.reloadAccount();
            })
          }
        />
      </Part>
      <BackLink to="/admin/users" label="users.back" />
    </Page>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Part({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className="mt-8">
      <h2 className="font-medium">{title}</h2>
      <p className="mt-1 mb-6 text-sm text-muted">{text}</p>
      {children}
    </section>
  );
}
