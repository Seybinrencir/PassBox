import { useId, useRef, useState, type Ref } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { BackLink } from "../../components/BackLink";
import { Button } from "../../components/Button";
import { Form } from "../../components/Form";
import { Page } from "../../components/Page";
import {
  CheckboxField,
  PasswordField,
  SelectField,
  TextAreaField,
  TextField,
} from "../../components/TextField";
import { useI18n } from "../../i18n/context";
import { FormError } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { ItemMissing } from "./ItemMissing";
import {
  changedFields,
  emptyItem,
  fieldsOf,
  fieldValue,
  itemTypes,
  readItem,
  type FieldSpec,
  type ItemType,
} from "./itemTypes";
import { useLeave, useStillShown } from "./navigation";
import { PasswordGenerator } from "./PasswordGenerator";
import { useFolders, useItems, useVaultStore } from "./vaultContext";
import { ItemConflict, type Entry } from "./vaultStore";

/** Suggestions only: the type of a database is free text, so a new one needs no new format. */
const engines = ["postgresql", "mysql", "mariadb", "mongodb", "redis", "sqlserver", "oracle"];

export function NewItemMenu() {
  const { t } = useI18n();
  return (
    <Page title={t("vault.newItem")}>
      <p className="mt-2 text-muted">{t("newItem.text")}</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {itemTypes.map((type) => (
          <li key={type}>
            {/* Replaced: after saving, Back leads to the list and not to this menu. */}
            <Link
              to={`/new/${type}`}
              replace
              className="block h-full rounded-md border border-line bg-surface p-4 hover:border-accent"
            >
              <span className="block font-medium">{t(`type.${type}`)}</span>
              <span className="mt-1 block text-sm text-muted">{t(`type.${type}.hint`)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <BackLink />
    </Page>
  );
}

export function NewItem() {
  const { type } = useParams();
  const known = itemTypes.find((candidate) => candidate === type);
  if (!known) return <Navigate to="/new" replace />;
  return <ItemForm key={known} type={known} entry={null} />;
}

export function EditItem() {
  const { id = "" } = useParams();
  return <EditItemWithId key={id} id={id} />;
}

function EditItemWithId({ id }: { id: string }) {
  const { entries } = useItems();
  // The version that the change starts from. If another tab changes the item meanwhile, what the
  // user is typing stays, and saving tells them.
  const [entry] = useState(() => entries.find((candidate) => candidate.id === id) ?? null);
  if (!entry) return <ItemMissing />;
  return <ItemForm type={entry.item.type} entry={entry} />;
}

function ItemForm({ type, entry }: { type: ItemType; entry: Entry | null }) {
  const { t, language } = useI18n();
  const store = useVaultStore();
  const navigate = useNavigate();
  const leave = useLeave();
  const stillShown = useStillShown();
  const folders = useFolders();
  // After a conflict, saving writes over the version that is current then; null if it was deleted.
  const [conflict, setConflict] = useState<{ current: Entry | null } | null>(null);
  const [changedThere, setChangedThere] = useState<MessageKey[]>([]);
  const password = useRef<HTMLInputElement>(null);
  const base = conflict ? conflict.current : entry;
  const item = entry?.item ?? emptyItem(type);

  const save = async (field: (name: string) => string) => {
    setChangedThere([]);
    const draft = readItem(type, field);
    let saved: Entry;
    try {
      saved = await store.save(draft, base);
    } catch (error) {
      if (!(error instanceof ItemConflict)) throw error;
      const { current } = error;
      setConflict({ current });
      if (current && base) setChangedThere(changedFields(base.item, current.item));
      throw new FormError(current ? "item.conflict" : "item.conflictDeleted");
    }
    if (!stillShown()) return;
    if (saved.id === entry?.id) leave(`/items/${saved.id}`);
    else void navigate(`/items/${saved.id}`, { replace: true });
  };

  const discard = () => {
    if (entry && !base) void navigate("/", { replace: true });
    else leave(entry ? `/items/${entry.id}` : "/");
  };

  const title = entry
    ? t("item.editTitle", { name: entry.item.name })
    : t("item.newTitle", { type: t(`type.${type}`) });

  return (
    <Page title={title}>
      <Form
        submit={conflict ? "item.saveMine" : "item.save"}
        onSubmit={save}
        detail={
          changedThere.length > 0 &&
          t("item.changedThere", {
            fields: new Intl.ListFormat(language).format(changedThere.map((label) => t(label))),
          })
        }
        actions={
          <Button look="secondary" onClick={discard}>
            {t(conflict ? "item.discard" : "item.cancel")}
          </Button>
        }
      >
        <TextField
          name="name"
          label={t("field.name")}
          defaultValue={item.name}
          required
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />
        {fieldsOf(type).map((spec) => (
          <div key={spec.name} className="space-y-3">
            <ItemField
              spec={spec}
              value={fieldValue(item, spec.name)}
              inputRef={spec.name === "password" ? password : undefined}
            />
            {spec.name === "password" && (
              <PasswordGenerator
                onUse={(generated) => {
                  if (password.current) password.current.value = generated;
                }}
              />
            )}
          </div>
        ))}
        {item.type !== "folder" && (
          <>
            <SelectField
              name="folderId"
              label={t("field.folder")}
              defaultValue={
                folders.some(({ id }) => id === item.folderId) ? (item.folderId ?? "") : ""
              }
            >
              <option value="">{t("vault.noFolder")}</option>
              {folders.map(({ id, item: folder }) => (
                <option key={id} value={id}>
                  {folder.name}
                </option>
              ))}
            </SelectField>
            <CheckboxField
              name="favorite"
              label={t("field.favorite")}
              defaultChecked={item.favorite}
            />
          </>
        )}
      </Form>
    </Page>
  );
}

function ItemField({
  spec,
  value,
  inputRef,
}: {
  spec: FieldSpec;
  value: string | number | null;
  inputRef?: Ref<HTMLInputElement> | undefined;
}) {
  const { t } = useI18n();
  const suggestions = useId();
  const text = value === null ? "" : String(value);
  // Nothing typed here goes to a spell checker, and the browser does not fill in saved logins.
  const field = { name: spec.name, label: t(spec.label), spellCheck: false, autoComplete: "off" };

  switch (spec.kind) {
    case "text":
      return spec.name === "engine" ? (
        <>
          <TextField {...field} defaultValue={text} list={suggestions} />
          <datalist id={suggestions}>
            {engines.map((engine) => (
              <option key={engine} value={engine} />
            ))}
          </datalist>
        </>
      ) : (
        <TextField {...field} defaultValue={text} autoCapitalize="none" />
      );
    case "url":
      return <TextField {...field} defaultValue={text} inputMode="url" autoCapitalize="none" />;
    case "secret":
      return (
        <PasswordField
          {...field}
          ref={inputRef}
          defaultValue={text}
          required={false}
          autoComplete="new-password"
        />
      );
    case "secretBlock":
      return <TextAreaField {...field} defaultValue={text} monospace autoCapitalize="none" />;
    case "notes":
      return <TextAreaField {...field} defaultValue={text} />;
    case "port":
      return (
        <TextField
          {...field}
          type="number"
          min={1}
          max={65535}
          step={1}
          inputMode="numeric"
          defaultValue={text}
          hint={t("item.portHint")}
        />
      );
    case "date":
      return <TextField {...field} type="date" defaultValue={text} />;
    case "environment":
      return (
        <SelectField name={spec.name} label={t(spec.label)} defaultValue={text}>
          <option value="live">{t("environment.live")}</option>
          <option value="test">{t("environment.test")}</option>
        </SelectField>
      );
  }
}
