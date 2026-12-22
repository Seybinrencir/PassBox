/** What a program or another server said, in its own words. */
export function Answer({ children }: { children: string }) {
  return <span className="mt-2 block font-mono text-sm break-words">{children}</span>;
}
