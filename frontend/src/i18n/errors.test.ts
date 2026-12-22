import { expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { CryptoError, type CryptoErrorCode } from "../crypto/error";
import { errorText, FormError } from "./errors";

it.each([
  "already_registered",
  "code_expired",
  "code_invalid",
  "csrf_failed",
  "email_login_refused",
  "email_not_set_up",
  "email_refused",
  "email_security",
  "email_unreachable",
  "invalid",
  "invalid_credentials",
  "invite_invalid",
  "last_admin",
  "locked_out",
  "network",
  "not_authenticated",
  "not_found",
  "own_account",
  "permission_denied",
  "recovery_expired",
  "registration_closed",
  "too_many_requests",
  "two_factor_expired",
  "two_factor_not_started",
  "two_factor_off",
  "two_factor_on",
  "two_factor_required",
  "vault_full",
  "worker_unavailable",
])("has a text for %s from the server", (code) => {
  expect(errorText(new ApiError(code))).toBe(`error.${code}`);
});

it.each<CryptoErrorCode>([
  "decrypt",
  "format",
  "item_too_large",
  "kdf_failed",
  "kdf_settings",
  "version",
])(
  "has a text for %s from the encryption module",
  (code) => {
    expect(errorText(new CryptoError(code))).toBe(`error.${code}`);
  },
);

it("uses the text of a form error", () => {
  expect(errorText(new FormError("newPassword.mismatch"))).toBe("newPassword.mismatch");
});

it.each(["toString", "something_new"])("has a text for the unknown code %s", (code) => {
  expect(errorText(new ApiError(code))).toBe("error.unexpected");
});

it("shows a bug to developers as well", () => {
  const log = vi.spyOn(console, "error").mockReturnValue();
  const bug = new TypeError("x is undefined");
  expect(errorText(bug)).toBe("error.unexpected");
  expect(log).toHaveBeenCalledWith(bug);
});
