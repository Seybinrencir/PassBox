import { beforeEach, describe, expect, it, vi } from "vitest";

import { initialLanguage, languages, messages, saveLanguage } from "./messages";

describe("çeviri dosyaları", () => {
  it.each(languages)("%s dilinde eksik, fazla veya boş metin yok", (language) => {
    expect(Object.keys(messages[language]).sort()).toEqual(Object.keys(messages.tr).sort());
    expect(Object.values(messages[language]).filter((text) => text.trim() === "")).toEqual([]);
  });
});

describe("ilk dil", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each([
    { browser: ["tr-TR", "en-US"], expected: "tr" },
    { browser: ["de-DE", "tr"], expected: "tr" },
    { browser: ["en-GB"], expected: "en" },
    { browser: ["de-DE"], expected: "en" },
  ])("tarayıcı $browser isterse $expected", ({ browser, expected }) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);

    expect(initialLanguage()).toBe(expected);
  });

  it("kullanıcının seçimi tarayıcıdan önce gelir", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["tr-TR"]);
    saveLanguage("en");

    expect(initialLanguage()).toBe("en");
  });
});
