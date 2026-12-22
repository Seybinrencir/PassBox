import type { ReactNode } from "react";

const looks = {
  accent: "border-accent text-accent",
  danger: "border-danger text-danger",
};

/** A short mark next to a name. */
export function Badge({
  look = "accent",
  children,
}: {
  look?: keyof typeof looks;
  children: ReactNode;
}) {
  return <span className={`rounded-sm border px-1.5 text-xs ${looks[look]}`}>{children}</span>;
}
