import type { ComponentProps } from "react";

const looks = {
  primary: "bg-accent text-on-accent hover:bg-accent-strong",
  secondary: "border border-line bg-surface hover:border-accent",
};

interface Props extends Omit<ComponentProps<"button">, "className"> {
  look?: keyof typeof looks;
}

export function Button({ look = "primary", type = "button", ...button }: Props) {
  return (
    <button
      type={type}
      className={`rounded-md px-4 py-2 font-medium aria-disabled:opacity-60 ${looks[look]}`}
      {...button}
    />
  );
}
