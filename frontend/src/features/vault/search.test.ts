import { expect, it } from "vitest";
import { fold, matches } from "./search";

it.each([
  ["Işık", "isik"],
  ["IŞIK", "isik"],
  ["İstanbul", "istanbul"],
  ["Çağrı Öztürk", "cagri ozturk"],
  ["ＧｉｔＨｕｂ", "github"],
  ["Crème brûlée", "creme brulee"],
])("folds %s to %s", (text, folded) => {
  expect(fold(text)).toBe(folded);
});

it.each([
  ["isik", true],
  ["IŞIK", true],
  ["ışık", true],
  ["  github   ışık ", true],
  ["ışık bank", false],
  ["", true],
])("the query %j finds the text: %s", (query, found) => {
  expect(matches(fold("GitHub\nIşık Yılmaz"), query)).toBe(found);
});
