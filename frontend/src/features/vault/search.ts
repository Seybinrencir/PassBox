/**
 * Lowercase, without accents, and the Turkish dotless ı as i, so that `isik` finds `Işık` and
 * `İstanbul` is found by `istanbul`. toLowerCase is the same in every language, unlike
 * toLocaleLowerCase, which would turn I into ı for Turkish only.
 */
export function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i").toLowerCase();
}

/** Every word of the query has to appear somewhere in the folded text. */
export function matches(folded: string, query: string): boolean {
  return fold(query)
    .split(/\s+/)
    .every((word) => folded.includes(word));
}
