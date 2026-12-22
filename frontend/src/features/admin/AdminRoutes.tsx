import { Navigate, Route, Routes } from "react-router";
import type { Account } from "../../api/account";
import { AdminPage } from "./AdminPage";
import { InvitesPage } from "./InvitesPage";
import { SettingsPage } from "./SettingsPage";
import { SystemPage } from "./SystemPage";
import { UsersPage } from "./UsersPage";

/** The screens of an admin. The server checks the rights again at every request. */
export function AdminRoutes({ account }: { account: Account }) {
  return (
    <Routes>
      <Route index element={<AdminPage />} />
      <Route path="users/*" element={<UsersPage own={account.email} />} />
      <Route path="invites" element={<InvitesPage />} />
      <Route path="settings" element={<SettingsPage account={account} />} />
      <Route path="system" element={<SystemPage own={account.email} />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
