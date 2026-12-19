import { afterEach, expect, it, vi } from "vitest";
import en from "./en.json";
import { initialLanguage } from "./messages";
import tr from "./tr.json";

afterEach(() => {
  localStorage.clear();
});

it("iki dilde de aynı metinler var ve hiçbiri boş değil", () => {
  expect(Object.keys(en)).toEqual(Object.keys(tr));
  for (const text of [...Object.values(en), ...Object.values(tr)]) expect(text.trim()).not.toBe("");
});

it.each([
  [["tr-CY"], null, "tr"],
  [["de", "tr"], null, "tr"],
  [["de"], null, "en"],
  [["tr"], "en", "en"],
  [["tr"], "toString", "tr"],
])("tarayıcı %j, kayıtlı seçim %s ise dil %s olur", (browser, saved, expected) => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);
  if (saved) localStorage.setItem("passbox.language", saved);
  expect(initialLanguage()).toBe(expected);
});
