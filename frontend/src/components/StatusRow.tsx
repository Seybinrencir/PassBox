import type { ReactNode } from "react";

const dotColor = { neutral: "bg-muted", ok: "bg-ok", failed: "bg-danger" };

/** A line of a status list. The help below it says what to do if something is wrong. */
export function StatusRow({
  label,
  state,
  value,
  help,
}: {
  label: string;
  state: keyof typeof dotColor;
  value: string;
  help?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={`size-2 rounded-full ${dotColor[state]}`} />
        {value}
      </dd>
      {help && <dd className="mt-1 w-full text-sm text-muted">{help}</dd>}
    </div>
  );
}
