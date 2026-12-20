import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { useI18n } from "../i18n/context";

interface Props extends Omit<ComponentProps<"input">, "id" | "className"> {
  label: string;
  hint?: ReactNode;
}

export function TextField({ label, hint, ...input }: Props) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hintId}
        className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2"
        {...input}
      />
      {hint && (
        <p id={hintId} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function PasswordField(props: Omit<Props, "type">) {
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
