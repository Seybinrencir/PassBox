import type { User } from "../../api/admin";
import { Badge } from "../../components/Badge";
import { useI18n } from "../../i18n/context";

/** `own` is the address of the admin who looks at the user. */
export function UserBadges({ user, own }: { user: User; own: string }) {
  const { t } = useI18n();
  return (
    <>
      {user.email === own && <Badge>{t("users.you")}</Badge>}
      {user.is_admin && <Badge>{t("users.admin")}</Badge>}
      {!user.is_active && <Badge look="danger">{t("users.disabled")}</Badge>}
    </>
  );
}
