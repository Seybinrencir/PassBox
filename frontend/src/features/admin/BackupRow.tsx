import type { SystemStatus } from "../../api/admin";
import { Answer } from "../../components/Answer";
import { useDescribe } from "../../components/device";
import { StatusRow } from "../../components/StatusRow";
import { useI18n } from "../../i18n/context";

const storages = { b2: "Backblaze B2", r2: "Cloudflare R2" };

/** The last backup, and what to do if there is a problem with it. */
export function BackupRow({ backup }: { backup: SystemStatus["backup"] }) {
  const { t, language } = useI18n();
  const describe = useDescribe();
  const { set_up, last, late, problem } = backup;

  const size = (bytes: number) => {
    const [unit, factor] =
      bytes < 1e6 ? ["kilobyte", 1e3] : bytes < 1e9 ? ["megabyte", 1e6] : ["gigabyte", 1e9];
    return (bytes / factor).toLocaleString(language, {
      style: "unit",
      unit,
      maximumFractionDigits: 1,
    });
  };
  const help = () => {
    if (!set_up) return t("system.backup.off");
    if (problem) {
      return (
        <>
          {t("system.backup.failed", { time: describe.time(problem.at) })}{" "}
          {t(`system.backup.${problem.code}`)} {t("system.backup.retry")}
          {problem.detail && <Answer>{problem.detail}</Answer>}
        </>
      );
    }
    if (!last) return t("system.backup.first");
    if (late) return t("system.backup.late");
    if (!last.copied_to) return t("system.backup.local", { size: size(last.size) });
    return t("system.backup.copied", {
      size: size(last.size),
      storage: storages[last.copied_to],
    });
  };
  const failed = !set_up || !last || late || problem;
  return (
    <StatusRow
      label={t("system.backup")}
      state={failed ? "failed" : last.copied_to ? "ok" : "neutral"}
      value={last ? describe.time(last.made_at) : t("system.backup.none")}
      help={help()}
    />
  );
}
