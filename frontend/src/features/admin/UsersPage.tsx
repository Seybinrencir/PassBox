import { useDeferredValue, useMemo, useState, type ComponentProps } from "react";
import { Link, Navigate, Route, Routes, useParams } from "react-router";
import { listUsers, type User } from "../../api/admin";
import { LongList } from "../../components/LongList";
import { Page } from "../../components/Page";
import { TextField } from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { useDescribe } from "../../components/device";
import { Loading } from "../../components/Loading";
import { useLoad } from "../../components/useLoad";
import { BackLink } from "../../components/BackLink";
import { fold, matches } from "../vault/search";
import { UserBadges } from "./UserBadges";
import { UserView } from "./UserView";

/**
 * The list of users and the page of each one. They share the data, so it is loaded only once.
 * `own` is the address of the admin who looks at it.
 */
export function UsersPage({ own }: { own: string }) {
  const { t } = useI18n();
  const [state, reload, update] = useLoad(listUsers);
  const [query, setQuery] = useState("");
  const [deleted, setDeleted] = useState<User | null>(null);

  if (state.status !== "ready") {
    return (
      <Page title={t("users.title")}>
        <Loading state={state} onRetry={reload}>
          {() => null}
        </Loading>
        <BackLink to="/admin" label="admin.back" />
      </Page>
    );
  }
  return (
    <Routes>
      <Route
        index
        element={
          <UserList
            users={state.data}
            own={own}
            query={query}
            onQueryChange={setQuery}
            deleted={deleted}
          />
        }
      />
      <Route
        path=":id"
        element={
          <SingleUser
            users={state.data}
            deleted={deleted}
            own={own}
            onChanged={(id, changes) => {
              setDeleted(null);
              update((users) =>
                users.map((user) => (user.id === id ? { ...user, ...changes } : user)),
              );
            }}
            onDeleted={(user) => {
              setDeleted(user);
              update((users) => users.filter(({ id }) => id !== user.id));
            }}
            onGone={reload}
          />
        }
      />
    </Routes>
  );
}

function SingleUser({
  users,
  deleted,
  ...rest
}: { users: readonly User[]; deleted: User | null } & Omit<
  ComponentProps<typeof UserView>,
  "user"
>) {
  const { t } = useI18n();
  const { id } = useParams();
  const user = users.find((candidate) => candidate.id === id);
  if (user) return <UserView key={user.id} user={user} {...rest} />;
  // The list says that it was deleted. An admin who has gone to another screen meanwhile is not
  // taken back, because this one is no longer there.
  if (deleted && deleted.id === id) return <Navigate to="/admin/users" replace />;
  return (
    <Page title={t("users.missingTitle")}>
      <p className="mt-4">{t("users.missing")}</p>
      <BackLink to="/admin/users" label="users.back" />
    </Page>
  );
}

function UserList({
  users,
  own,
  query,
  onQueryChange,
  deleted,
}: {
  users: readonly User[];
  own: string;
  query: string;
  onQueryChange: (query: string) => void;
  deleted: User | null;
}) {
  const { t, language } = useI18n();
  // Typing stays quick, while a list of thousands of users follows a moment later.
  const search = useDeferredValue(query);
  const sorted = useMemo(
    () => [...users].sort((a, b) => (a.email < b.email ? -1 : 1)),
    [users],
  );
  const shown = useMemo(
    () => sorted.filter(({ email }) => matches(fold(email), search)),
    [sorted, search],
  );
  const count = shown.length;
  return (
    <Page title={t("users.title")}>
      <p className="mt-2 text-muted">{t("users.text")}</p>
      {deleted && (
        <p role="status" className="mt-4 text-ok">
          {t("user.deleted", { email: deleted.email })}
        </p>
      )}
      <div className="mt-6">
        <TextField
          type="search"
          label={t("users.search")}
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <p role="status" className="mt-6 text-sm text-muted">
        {count === 0
          ? t("users.noMatch")
          : t(count === 1 ? "users.count.one" : "users.count.other", {
              count: count.toLocaleString(language),
            })}
      </p>
      {count > 0 && (
        <LongList key={search} items={shown}>
          {(user) => <UserRow key={user.id} user={user} own={own} />}
        </LongList>
      )}
      <BackLink to="/admin" label="admin.back" />
    </Page>
  );
}

function UserRow({ user, own }: { user: User; own: string }) {
  const { t, language } = useI18n();
  const describe = useDescribe();
  const details = [
    user.last_login_at
      ? t("users.lastLogin", { date: describe.time(user.last_login_at) })
      : t("users.neverLoggedIn"),
    t("users.items", { count: user.items.toLocaleString(language) }),
    t(user.two_factor ? "users.twoFactorOn" : "users.twoFactorOff"),
  ];
  return (
    <li>
      <Link to={`/admin/users/${user.id}`} className="block px-4 py-3 hover:bg-page">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 font-medium break-all">{user.email}</span>
          <UserBadges user={user} own={own} />
        </span>
        <span className="block text-sm text-muted">{details.join(" · ")}</span>
      </Link>
    </li>
  );
}
