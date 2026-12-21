import { useId, useState, type KeyboardEvent } from "react";
import { Button } from "../../components/Button";
import {
  characterSets,
  generatePassword,
  minPasswordLength,
  type CharacterSet,
} from "../../crypto/generator";
import { useI18n } from "../../i18n/context";

const allSets = Object.keys(characterSets) as CharacterSet[];
const longest = 64;

interface Options {
  length: number;
  sets: CharacterSet[];
}

function generate(options: Options): string {
  return options.sets.length > 0 ? generatePassword(options) : "";
}

/** The controls sit inside the item form, so Enter must not send that form. */
function keepEnter(event: KeyboardEvent) {
  if (event.key === "Enter") event.preventDefault();
}

/** Opens below a password field and hands the chosen password to it. */
export function PasswordGenerator({ onUse }: { onUse: (password: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [options, setOptions] = useState<Options | null>(null);
  const [password, setPassword] = useState("");

  const choose = (next: Options) => {
    setOptions(next);
    setPassword(generate(next));
  };

  if (!options) {
    return (
      <Button
        look="secondary"
        size="small"
        onClick={() => {
          choose({ length: 20, sets: allSets });
        }}
      >
        {t("generator.open")}
      </Button>
    );
  }

  return (
    <fieldset className="space-y-3 rounded-md border border-line p-4">
      <legend className="px-1 font-medium">{t("generator.open")}</legend>
      <output
        htmlFor={`${id}-length`}
        aria-live="polite"
        className="block min-h-6 font-mono break-all"
      >
        {password}
      </output>
      <div>
        <label htmlFor={`${id}-length`} className="block text-sm">
          {t("generator.length")}: {options.length}
        </label>
        <input
          id={`${id}-length`}
          type="range"
          min={minPasswordLength}
          max={longest}
          value={options.length}
          onKeyDown={keepEnter}
          onChange={(event) => {
            choose({ ...options, length: Number(event.target.value) });
          }}
          className="w-full accent-accent"
        />
      </div>
      {allSets.map((set) => (
        <label key={set} className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            checked={options.sets.includes(set)}
            onKeyDown={keepEnter}
            onChange={(event) => {
              const sets = event.target.checked
                ? allSets.filter((other) => other === set || options.sets.includes(other))
                : options.sets.filter((other) => other !== set);
              choose({ ...options, sets });
            }}
          />
          {t(`generator.${set}`)}
        </label>
      ))}
      {options.sets.length === 0 && (
        <p role="alert" className="text-sm text-danger">
          {t("generator.noSet")}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          size="small"
          aria-disabled={!password}
          onClick={() => {
            if (password) onUse(password);
          }}
        >
          {t("generator.use")}
        </Button>
        <Button
          look="secondary"
          size="small"
          onClick={() => {
            choose(options);
          }}
        >
          {t("generator.again")}
        </Button>
      </div>
    </fieldset>
  );
}
