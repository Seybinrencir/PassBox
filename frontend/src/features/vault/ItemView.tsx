import { useId, useState, type ReactNode } from "react";
import { Navigate, useParams } from "react-router";
import { Button, ButtonLink } from "../../components/Button";
import { CopyButton } from "../../components/CopyButton";
import { Page } from "../../components/Page";
import { useI18n } from "../../i18n/context";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { BackLink } from "./BackLink";
import {
  connectionAddress,
  expiry,
  fieldsOf,
  fieldValue,
  localToday,
  sshCommand,
  webAddress,
  type FieldSpec,
} from "./itemTypes";
import { ItemMissing } from "./ItemMissing";
import { useItems, useVaultStore } from "./vaultContext";
import { ItemConflict, type Entry, type Faulty } from "./vaultStore";

export function ItemView({ onShowFolder }: { onShowFolder: (folderId: string) => void }) {
  const { id = "" } = useParams();
  const { entries, faulty } = useItems();
  // Set while the item is deleted here. Once it has left the store, the list opens; if the user has
  // gone to another screen meanwhile, this one is no longer there to take them back.
  const [deleting, setDeleting] = useState<string | null>(null);
  const entry = entries.find((candidate) => candidate.id === id);
  const broken = faulty.find((candidate) => candidate.id === id);

  if (entry) {
    return (
      <EntryView
        key={entry.id}
        entry={entry}
        onDeleting={setDeleting}
        onShowFolder={onShowFolder}
      />
    );
  }
  if (deleting === id) return <Navigate to="/" replace />;
  if (broken) return <FaultyView key={broken.id} item={broken} onDeleting={setDeleting} />;
  return <ItemMissing />;
}

interface Deleting {
  /** Called with the ID before the item is deleted, and with null if that fails. */
  onDeleting: (id: string | null) => void;
}

function EntryView({
  entry,
  onDeleting,
  onShowFolder,
}: { entry: Entry; onShowFolder: (folderId: string) => void } & Deleting) {
  const { t } = useI18n();
  const store = useVaultStore();
  const { entries } = useItems();
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const { item } = entry;
  const folder =
    item.type === "folder" ? null : entries.find(({ id }) => id === item.folderId) ?? null;
  const due = expiry(item, localToday());

  const toggleFavorite = async () => {
    if (item.type === "folder" || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await store.save({ ...item, favorite: !item.favorite }, entry);
    } catch (error) {
      // The store now holds the newest version, and this screen shows it.
      setNotice(error instanceof ItemConflict ? "item.changedElsewhere" : errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={item.name}>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        <span>{t(`type.${item.type}`)}</span>
        {folder && (
          <span>
            {t("field.folder")}: {folder.item.name}
          </span>
        )}
        {due && (
          <span className="rounded-sm border border-danger px-1.5 text-xs text-danger">
            {t(due === "expired" ? "item.expired" : "item.expiresSoon")}
          </span>
        )}
      </p>

      {notice && (
        <p role="alert" className="mt-4 text-danger">
          {t(notice)}
        </p>
      )}

      {item.type === "folder" ? (
        <FolderSummary
          id={entry.id}
          onShowFolder={() => {
            onShowFolder(entry.id);
          }}
        />
      ) : (
        <dl className="mt-6 divide-y divide-line border-y border-line">
          {fieldsOf(item.type).map((spec) => (
            <FieldRow key={spec.name} spec={spec} value={fieldValue(item, spec.name)} />
          ))}
        </dl>
      )}

      {item.type === "ssh" && <Shortcut text={sshCommand(item)} label="item.copySsh" />}
      {item.type === "database" && (
        <Shortcut text={connectionAddress(item)} label="item.copyConnection" />
      )}

      <div className="mt-8 flex flex-wrap gap-3">
        <ButtonLink to={`/items/${entry.id}/edit`} look="secondary">
          {t("item.edit")}
        </ButtonLink>
        {item.type !== "folder" && (
          <Button
            look="secondary"
            aria-pressed={item.favorite}
            aria-disabled={busy}
            onClick={() => void toggleFavorite()}
          >
            {t(item.favorite ? "item.removeFavorite" : "item.addFavorite")}
          </Button>
        )}
      </div>

      <DeleteItem
        target={entry}
        question={item.type === "folder" ? "item.deleteFolderConfirm" : "item.deleteConfirm"}
        onDeleting={onDeleting}
        onConflict={() => {
          setNotice("item.deleteConflict");
        }}
      />
      <BackLink />
    </Page>
  );
}

function FolderSummary({ id, onShowFolder }: { id: string; onShowFolder: () => void }) {
  const { t, language } = useI18n();
  const { entries } = useItems();
  const count = entries.filter(({ item }) => item.type !== "folder" && item.folderId === id).length;
  return (
    <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
      <p>{t("item.folderCount", { count: count.toLocaleString(language) })}</p>
      {count > 0 && (
        <Button look="secondary" size="small" onClick={onShowFolder}>
          {t("item.showFolder")}
        </Button>
      )}
    </div>
  );
}

function FieldRow({ spec, value }: { spec: FieldSpec; value: string | number | null }) {
  const { t, language } = useI18n();
  if (value === null || value === "") return null;
  const label = t(spec.label);
  const text = String(value);

  switch (spec.kind) {
    case "secret":
    case "secretBlock":
      return <SecretRow label={label} text={text} block={spec.kind === "secretBlock"} />;
    case "url": {
      const address = webAddress(text);
      return (
        <Row label={label} actions={<CopyButton text={text} field={label} size="small" />}>
          {address ? (
            // noreferrer: the site does not learn the address of PassBox.
            <a
              href={address}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent break-all hover:text-accent-strong"
            >
              {text}
            </a>
          ) : (
            <span className="break-all">{text}</span>
          )}
        </Row>
      );
    }
    case "notes":
      return (
        <Row label={label} actions={<CopyButton text={text} field={label} size="small" />}>
          <p className="whitespace-pre-wrap break-words">{text}</p>
        </Row>
      );
    case "date":
      return (
        <Row label={label}>
          {/* The date has no time of day, so it is shown as it is in every time zone. */}
          {new Date(`${text}T00:00:00Z`).toLocaleDateString(language, {
            dateStyle: "long",
            timeZone: "UTC",
          })}
        </Row>
      );
    case "environment":
      return (
        <Row label={label}>{t(text === "test" ? "environment.test" : "environment.live")}</Row>
      );
    case "text":
    case "port":
      return (
        <Row label={label} actions={<CopyButton text={text} field={label} size="small" />}>
          <span className="break-all">{text}</span>
        </Row>
      );
  }
}

function SecretRow({ label, text, block }: { label: string; text: string; block: boolean }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <Row
      label={label}
      actions={
        <>
          <Button
            look="secondary"
            size="small"
            aria-label={t(visible ? "password.hideField" : "password.showField", { field: label })}
            onClick={() => {
              setVisible(!visible);
            }}
          >
            {t(visible ? "password.hide" : "password.show")}
          </Button>
          <CopyButton text={text} field={label} size="small" />
        </>
      }
    >
      {!visible ? (
        <>
          <span aria-hidden="true">••••••••</span>
          <span className="sr-only">{t("item.hidden")}</span>
        </>
      ) : block ? (
        <pre className="font-mono text-sm whitespace-pre-wrap break-all">{text}</pre>
      ) : (
        <span className="font-mono break-all">{text}</span>
      )}
    </Row>
  );
}

function Row({
  label,
  actions,
  children,
}: {
  label: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">{children}</div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </dd>
    </div>
  );
}

/** A ready command or address, built from the fields. */
function Shortcut({ text, label }: { text: string | null; label: MessageKey }) {
  if (!text) return null;
  return (
    <div className="mt-6">
      <CopyButton text={text} label={label} />
    </div>
  );
}

function DeleteItem({
  target,
  question,
  onDeleting,
  onConflict,
}: {
  target: { id: string; revision: number };
  question: MessageKey;
  onConflict: () => void;
} & Deleting) {
  const { t } = useI18n();
  const store = useVaultStore();
  const questionId = useId();
  const [asking, setAsking] = useState(false);
  // The buttons that a keyboard was on disappear, so the focus is moved to the one that replaces
  // them: Cancel when the question opens, Delete again when it closes.
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onDeleting(target.id);
    try {
      await store.delete(target);
    } catch (caught) {
      onDeleting(null);
      setBusy(false);
      setAsking(false);
      setAnswered(true);
      if (caught instanceof ItemConflict) onConflict();
      else setError(errorText(caught));
    }
  };

  return (
    <div className="mt-8 border-t border-line pt-6">
      {asking ? (
        <div role="group" aria-labelledby={questionId} className="space-y-3">
          <p id={questionId}>{t(question)}</p>
          <div className="flex flex-wrap gap-3">
            <Button look="danger" aria-disabled={busy} onClick={() => void remove()}>
              {t(busy ? "form.busy" : "item.deleteYes")}
            </Button>
            <Button
              look="secondary"
              autoFocus
              onClick={() => {
                setAsking(false);
                setAnswered(true);
              }}
            >
              {t("item.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          look="secondary"
          autoFocus={answered}
          onClick={() => {
            setAsking(true);
          }}
        >
          {t("item.delete")}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {t(error)}
        </p>
      )}
    </div>
  );
}

function FaultyView({ item, onDeleting }: { item: Faulty } & Deleting) {
  const { t } = useI18n();
  return (
    <Page title={t("vault.faulty")}>
      <p className="mt-4">{t("item.faulty")}</p>
      <p className="mt-2 text-muted">
        {t(item.error === "version" ? "error.version" : "error.format")}
      </p>
      <DeleteItem
        target={item}
        question="item.deleteConfirm"
        onDeleting={onDeleting}
        onConflict={() => undefined}
      />
      <BackLink />
    </Page>
  );
}
