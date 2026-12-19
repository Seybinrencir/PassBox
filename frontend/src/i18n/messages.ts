import en from "./en.json";
import tr from "./tr.json";

export const languages = { tr: "Türkçe", en: "English" } as const;
export type Language = keyof typeof languages;
export type MessageKey = keyof typeof tr;

// Bir dilde eksik kalan metin derlemede hata verir.
export const messages: Record<Language, Record<MessageKey, string>> = { tr, en };

const storageKey = "passbox.language";

function isLanguage(value: string | null | undefined): value is Language {
  return value != null && Object.hasOwn(languages, value);
}

/** Önce kullanıcının seçtiği dil, yoksa tarayıcının dillerinden ilk desteklenen. */
export function initialLanguage(): Language {
  const saved = localStorage.getItem(storageKey);
  if (isLanguage(saved)) return saved;
  return navigator.languages.map((tag) => tag.split("-")[0]).find(isLanguage) ?? "en";
}

export function saveLanguage(language: Language): void {
  localStorage.setItem(storageKey, language);
}
