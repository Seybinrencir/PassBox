import en from "./en.json";
import tr from "./tr.json";

export const languages = ["tr", "en"] as const;

export type Language = (typeof languages)[number];
export type MessageKey = keyof typeof tr;

export const messages: Record<Language, Record<MessageKey, string>> = { tr, en };

const STORAGE_KEY = "passbox.language";

function isLanguage(value: string | null | undefined): value is Language {
  return languages.some((language) => language === value);
}

/** Önce kullanıcının seçtiği dil, sonra tarayıcının dilleri, hiçbiri yoksa İngilizce. */
export function initialLanguage(): Language {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (isLanguage(saved)) return saved;
  return navigator.languages.map((tag) => tag.split("-")[0]).find(isLanguage) ?? "en";
}

export function saveLanguage(language: Language): void {
  localStorage.setItem(STORAGE_KEY, language);
}
