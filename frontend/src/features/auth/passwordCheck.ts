export interface StrengthRequest {
  password: string;
  /** Words that an attacker would try first for this user. */
  knownWords: string[];
}

/** The zxcvbn score, from 0 to 4. */
export type StrengthResponse = number;

export type PasswordProblem = "too_short" | "too_weak";

const minimumLength = 12;
// With 3, Ankara2024!! would be accepted.
const minimumScore = 4;

/**
 * Says whether a Master Password is good enough. Only the browser can check this, because the
 * server never sees the password. The word lists take up to a second to load and stay in a
 * separate Worker, so the page does not freeze.
 */
export class PasswordChecker {
  #worker: Worker | null;
  readonly #knownWords: string[];
  // The Worker answers in the order of the questions.
  #waiting: { resolve: (score: number) => void; reject: (error: Error) => void }[] = [];

  constructor(email: string) {
    this.#knownWords = ["passbox", ...wordsIn(email)];
    this.#worker = this.#start();
  }

  #start(): Worker {
    const worker = new Worker(new URL("./strength.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<StrengthResponse>) => {
      this.#waiting.shift()?.resolve(data);
    };
    worker.onerror = () => {
      // It would never answer again. The next question starts another one.
      worker.terminate();
      this.#worker = null;
      for (const { reject } of this.#waiting) reject(new Error("The strength check failed."));
      this.#waiting = [];
    };
    return worker;
  }

  /** null if the password is good enough for a Master Password. */
  async check(password: string): Promise<PasswordProblem | null> {
    // The same form that the keys are derived from.
    const normalized = password.normalize("NFKC");
    const score = await this.score(normalized);
    // Not checked before the Worker is asked, so that the answers stay in order.
    if (Array.from(normalized).length < minimumLength) return "too_short";
    return score < minimumScore ? "too_weak" : null;
  }

  /** The zxcvbn score from 0 to 4. `knownWords` are more words that an attacker would try first. */
  score(password: string, knownWords: string[] = []): Promise<StrengthResponse> {
    const request: StrengthRequest = { password, knownWords: [...this.#knownWords, ...knownWords] };
    const worker = (this.#worker ??= this.#start());
    return new Promise((resolve, reject) => {
      this.#waiting.push({ resolve, reject });
      worker.postMessage(request);
    });
  }

  close(): void {
    this.#worker?.terminate();
  }
}

/** The text and its words, without the short ones, which zxcvbn finds anyway. */
export function wordsIn(text: string): string[] {
  return [text, ...text.split(/[^\p{L}\p{N}]+/u)].filter((word) => word.length > 2);
}
