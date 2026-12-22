/**
 * The CSP (nginx/snippets/app.conf) turns Trusted Types on: the browser refuses every text that
 * would become HTML, code or the address of a script. The only exceptions are the addresses of
 * PassBox's own workers. TypeScript does not know this interface of the browser yet.
 */
interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createScriptURL: (address: string) => string | null },
  ): unknown;
}

// Vite adds a hash of the content to the name of the file.
const workerFile = /^\/assets\/\w+\.worker-[\w-]+\.js$/;

const { trustedTypes } = globalThis as { trustedTypes?: TrustedTypes };
// The browser asks the policy with the name "default" about every text that it would refuse.
trustedTypes?.createPolicy("default", {
  createScriptURL(address) {
    const { origin, pathname } = new URL(address, location.href);
    return origin === location.origin && workerFile.test(pathname) ? address : null;
  },
});
