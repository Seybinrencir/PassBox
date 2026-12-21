import { useI18n } from "../../i18n/context";

interface Device {
  browser: string | null;
  os: string | null;
}

/** Names a device and a moment the way the language of the interface writes them. */
export function useDescribe() {
  const { t, language } = useI18n();
  return {
    device: ({ browser, os }: Device) =>
      t("device.name", {
        browser: browser ?? t("device.unknownBrowser"),
        os: os ?? t("device.unknownOs"),
      }),
    time: (iso: string) =>
      new Date(iso).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }),
  };
}
