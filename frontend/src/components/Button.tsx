import type { ComponentProps } from "react";
import { Link } from "react-router";

const looks = {
  primary: "bg-accent text-on-accent hover:bg-accent-strong",
  secondary: "border border-line bg-surface hover:border-accent",
  danger: "bg-danger text-on-accent hover:opacity-90",
};

const sizes = {
  normal: "px-4 py-2",
  small: "px-3 py-1 text-sm",
};

interface Looks {
  look?: keyof typeof looks;
  size?: keyof typeof sizes;
}

function buttonClass(
  look: keyof typeof looks = "primary",
  size: keyof typeof sizes = "normal",
): string {
  const shape = "inline-block rounded-md font-medium aria-disabled:opacity-60";
  return `${shape} ${sizes[size]} ${looks[look]}`;
}

export function Button({
  look,
  size,
  type = "button",
  ...button
}: Omit<ComponentProps<"button">, "className"> & Looks) {
  return <button type={type} className={buttonClass(look, size)} {...button} />;
}

/** A link that looks like a button, for a step that opens another screen. */
export function ButtonLink({
  look,
  size,
  ...link
}: Omit<ComponentProps<typeof Link>, "className"> & Looks) {
  return <Link className={buttonClass(look, size)} {...link} />;
}
