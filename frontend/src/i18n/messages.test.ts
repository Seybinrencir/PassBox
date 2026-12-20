import { afterEach, expect, it, vi } from "vitest";
import en from "./en.json";
import { fill, initialLanguage } from "./messages";
import tr from "./tr.json";

afterEach(() => {
  localStorage.clear();
});

it("both languages have the same texts and none is empty", () => {
  expect(Object.keys(en)).toEqual(Object.keys(tr));
  for (const text of [...Object.values(en), ...Object.values(tr)]) expect(text.trim()).not.toBe("");
});

it("both languages have the same placeholders", () => {
  const placeholders = (texts: Record<string, string>) =>
    Object.entries(texts).map(([key, text]) => [key, text.match(/\{\w+\}/g)?.sort()]);
  expect(placeholders(en)).toEqual(placeholders(tr));
});

it("fills in the placeholders without changing the values", () => {
  const values = { email: "$&{date}@example.com", date: "today" };
  expect(fill("{email}, {date}, {other}", values)).toBe("$&{date}@example.com, today, {other}");
});

it.each([
  [["tr-CY"], null, "tr"],
  [["de", "tr"], null, "tr"],
  [["de"], null, "en"],
  [["tr"], "en", "en"],
  [["tr"], "toString", "tr"],
])("browser languages %j and saved choice %s give language %s", (browser, saved, expected) => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);
  if (saved) localStorage.setItem("passbox.language", saved);
  expect(initialLanguage()).toBe(expected);
});
