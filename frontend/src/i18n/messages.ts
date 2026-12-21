import en from "./en.json";
import tr from "./tr.json";

export const languages = { tr: "Türkçe", en: "English" } as const;
export type Language = keyof typeof languages;
export type MessageKey = keyof typeof tr;

// A text that is missing in one language fails the type check.
export const messages: Record<Language, Record<MessageKey, string>> = { tr, en };

export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(messages.en, key);
}

/** Puts the values into the {placeholders} of a text. */
export function fill(text: string, values: Record<string, string> = {}): string {
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}

const storageKey = "passbox.language";

function isLanguage(value: string | null | undefined): value is Language {
  return value != null && Object.hasOwn(languages, value);
}

/** The language the user chose, otherwise the first supported one of the browser's languages. */
export function initialLanguage(): Language {
  const saved = localStorage.getItem(storageKey);
  if (isLanguage(saved)) return saved;
  return navigator.languages.map((tag) => tag.split("-")[0]).find(isLanguage) ?? "en";
}

export function saveLanguage(language: Language): void {
  localStorage.setItem(storageKey, language);
}
