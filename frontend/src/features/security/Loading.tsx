import type { ReactNode } from "react";
import { Button } from "../../components/Button";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { Loaded } from "./useLoad";

/** Shows the data once it is there, otherwise that it is coming or why it did not. */
export function Loading<T>({
  state,
  onRetry,
  children,
}: {
  state: Loaded<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  const { t } = useI18n();
  switch (state.status) {
    case "loading":
      return (
        <p role="status" className="mt-6">
          {t("security.loading")}
        </p>
      );
    case "failed":
      return (
        <div role="alert" className="mt-6 space-y-4">
          <p>{t(errorText(state.error))}</p>
          <Button onClick={onRetry}>{t("action.retry")}</Button>
        </div>
      );
    case "ready":
      return children(state.data);
  }
}
