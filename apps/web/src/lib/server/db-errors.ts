import "server-only";

/** True for a PostgreSQL unique violation (23505), optionally on a given constraint, however Drizzle wraps it. */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  for (let cur: unknown = e, depth = 0; cur && depth < 4; depth++) {
    const err = cur as {
      code?: unknown;
      constraint_name?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (err.code === "23505") {
      return !constraint || err.constraint_name === constraint || err.constraint === constraint;
    }
    cur = err.cause;
  }
  return false;
}
