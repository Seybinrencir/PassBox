import { Navigate, Route, Routes } from "react-router";
import type { Account } from "../../api/account";
import { AdminPage } from "./AdminPage";
import { InvitePage } from "./InvitePage";
import { UsersPage } from "./UsersPage";

/** The screens of an admin. The server checks the rights again at every request. */
export function AdminRoutes({ account }: { account: Account }) {
  return (
    <Routes>
      <Route index element={<AdminPage />} />
      <Route path="users/*" element={<UsersPage own={account.email} />} />
      <Route path="invites" element={<InvitePage />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
