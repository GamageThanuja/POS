import { ApiClientError } from "./api-client";

/** Staff-facing text for a refused PIN (NFR-06 lockout included). */
export function pinErrorText(e: unknown): string {
  if (!(e instanceof ApiClientError)) return "Something went wrong. Try again.";
  if (e.code === "wrong_pin") {
    const base = e.message.endsWith(".") ? e.message : `${e.message}.`;
    const left = e.info.attemptsLeft;
    return left !== undefined && left <= 2
      ? `${base} ${left} ${left === 1 ? "try" : "tries"} left before this device locks.`
      : `${base} Try again.`;
  }
  return e.message;
}

/** When the PIN pad unlocks, if the error was a lockout. */
export function lockedUntil(e: unknown): Date | null {
  return e instanceof ApiClientError && e.code === "locked" && e.info.lockedUntil
    ? new Date(e.info.lockedUntil)
    : null;
}
