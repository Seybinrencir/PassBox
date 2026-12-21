import { CopyButton } from "../../components/CopyButton";

/** A new Recovery Key, shown once: easy to select, to copy and to write down. */
export function RecoveryKeyText({ text }: { text: string }) {
  return (
    <>
      <p className="my-5 rounded-md border border-line bg-surface p-4 font-mono leading-relaxed select-all">
        {text}
      </p>
      <CopyButton text={text} />
    </>
  );
}
