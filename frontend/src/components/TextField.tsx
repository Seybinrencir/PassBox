import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { useI18n } from "../i18n/context";

const inputClass = "mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2";

interface Labelled {
  label: string;
  hint?: ReactNode;
}

/** The label above, the hint below, and the ID that ties all three together. */
function Field({
  label,
  hint,
  children,
}: Labelled & { children: (id: string, hintId: string | undefined) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  hint,
  ...input
}: Labelled & Omit<ComponentProps<"input">, "id" | "className">) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) => (
        <input id={id} aria-describedby={hintId} className={inputClass} {...input} />
      )}
    </Field>
  );
}

export function TextAreaField({
  label,
  hint,
  monospace = false,
  ...textarea
}: Labelled & { monospace?: boolean } & Omit<ComponentProps<"textarea">, "id" | "className">) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) => (
        <textarea
          id={id}
          aria-describedby={hintId}
          rows={4}
          className={monospace ? `${inputClass} font-mono text-sm` : inputClass}
          {...textarea}
        />
      )}
    </Field>
  );
}

export function SelectField({
  label,
  hint,
  ...select
}: Labelled & Omit<ComponentProps<"select">, "id" | "className">) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) => (
        <select id={id} aria-describedby={hintId} className={inputClass} {...select} />
      )}
    </Field>
  );
}

export function CheckboxField({
  label,
  ...input
}: { label: string } & Omit<ComponentProps<"input">, "type" | "className">) {
  return (
    <label className="flex items-center gap-3">
      <input type="checkbox" className="size-5 accent-accent" {...input} />
      {label}
    </label>
  );
}

/** A choice with a hint that says what it means. */
export function ChoiceField({
  label,
  hint,
  ...input
}: Labelled & { type: "checkbox" | "radio" } & Omit<
    ComponentProps<"input">,
    "type" | "id" | "className"
  >) {
  const id = useId();
  return (
    <div className="flex gap-3">
      <input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-0.5 size-5 shrink-0 accent-accent"
        {...input}
      />
      <div>
        <label htmlFor={id}>{label}</label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-muted">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

export function PasswordField(props: Omit<ComponentProps<typeof TextField>, "type">) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      {/* While the password is visible, a cloud spell checker would send it to its own server. */}
      <TextField
        type={visible ? "text" : "password"}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        required
        {...props}
      />
      <button
        type="button"
        aria-label={t(visible ? "password.hideField" : "password.showField", {
          field: props.label,
        })}
        onClick={() => {
          setVisible(!visible);
        }}
        className="absolute top-0 right-0 text-sm text-accent hover:text-accent-strong"
      >
        {t(visible ? "password.hide" : "password.show")}
      </button>
    </div>
  );
}
