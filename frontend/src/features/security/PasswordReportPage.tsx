import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { Account } from "../../api/account";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { PasswordChecker } from "../auth/passwordCheck";
import { BackLink } from "../../components/BackLink";
import { useByName, useItems } from "../vault/vaultContext";
import { makeReport, type PasswordReport, type StoredPassword } from "./passwordReport";

export function PasswordReportPage({ account }: { account: Account }) {
  const { t } = useI18n();
  const { entries } = useItems();
  const [report, setReport] = useState<PasswordReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const checker = new PasswordChecker(account.email);
    let shown = true;
    makeReport(entries, (password, knownWords) => checker.score(password, knownWords)).then(
      (made) => {
        if (shown) setReport(made);
      },
      () => {
        if (shown) setFailed(true);
      },
    );
    return () => {
      shown = false;
      checker.close();
    };
  }, [entries, account.email]);

  let content;
  if (failed) {
    content = (
      <p role="alert" className="mt-6 text-danger">
        {t("error.unexpected")}
      </p>
    );
  } else if (!report) {
    content = (
      <p role="status" className="mt-6">
        {t("report.checking")}
      </p>
    );
  } else if (report.weak.length === 0 && report.reused.length === 0) {
    content = (
      <p role="status" className="mt-6 text-ok">
        {t("report.clean")}
      </p>
    );
  } else {
    content = <Results report={report} />;
  }

  return (
    <Page title={t("report.title")}>
      <p className="mt-2 text-muted">{t("report.text")}</p>
      {content}
      <BackLink to="/security" label="security.back" />
    </Page>
  );
}

function Results({ report }: { report: PasswordReport }) {
  const { t } = useI18n();
  const byName = useByName();
  const sorted = (passwords: StoredPassword[]) =>
    passwords.toSorted((a, b) => byName(a.entry, b.entry) || a.field.localeCompare(b.field));
  const groups = report.reused.map(sorted).toSorted((a, b) => b.length - a.length);
  return (
    <>
      <section aria-labelledby="weak" className="mt-6">
        <h2 id="weak" className="font-medium">
          {t("report.weak", { count: String(report.weak.length) })}
        </h2>
        <p className="text-sm text-muted">{t("report.weakText")}</p>
        <Passwords passwords={sorted(report.weak)} />
      </section>
      <section aria-labelledby="reused" className="mt-6">
        <h2 id="reused" className="font-medium">
          {t("report.reused", { count: String(groups.length) })}
        </h2>
        <p className="text-sm text-muted">{t("report.reusedText")}</p>
        {groups.map((group) => (
          <Passwords
            key={group.map(({ entry, field }) => entry.id + field).join()}
            passwords={group}
          />
        ))}
      </section>
    </>
  );
}

function Passwords({ passwords }: { passwords: StoredPassword[] }) {
  const { t } = useI18n();
  if (passwords.length === 0) return null;
  return (
    <ul className="mt-3 divide-y divide-line rounded-md border border-line bg-surface">
      {passwords.map(({ entry, field }) => (
        <li key={entry.id + field} className="flex flex-wrap items-baseline gap-x-3 px-4 py-3">
          <Link to={`/items/${entry.id}`} className="font-medium hover:underline">
            {entry.item.name}
          </Link>
          <span className="text-sm text-muted">
            {t(field === "password" ? "field.password" : "field.passphrase")}
          </span>
        </li>
      ))}
    </ul>
  );
}
