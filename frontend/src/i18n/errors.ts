import { ApiError } from "../api/client";
import { CryptoError } from "../crypto/error";
import { messages, type MessageKey } from "./messages";

/** A mistake in a form that the interface notices itself. */
export class FormError extends Error {
  readonly text: MessageKey;

  constructor(text: MessageKey) {
    super(text);
    this.name = "FormError";
    this.text = text;
  }
}

function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(messages.en, key);
}

/** The text that explains a failure to the user. */
export function errorText(error: unknown): MessageKey {
  if (error instanceof FormError) return error.text;
  if (error instanceof ApiError || error instanceof CryptoError) {
    const key = `error.${error.code}`;
    if (isMessageKey(key)) return key;
  } else {
    // A bug in the interface. The user cannot do anything with it, but a developer can.
    console.error(error);
  }
  return "error.unexpected";
}
