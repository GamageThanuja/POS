export type CheckResult = { ok: true; ms: number } | { ok: false; ms: number; error: string };

/** Runs `probe` with a timeout and reports latency. Error text is generic: no internals leak. */
export async function runCheck(
  probe: () => Promise<unknown>,
  timeoutMs = 2000,
  now: () => number = Date.now,
): Promise<CheckResult> {
  const started = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
    return { ok: true, ms: now() - started };
  } catch (e) {
    const error = e instanceof Error && e.message === "timeout" ? "timeout" : "unavailable";
    return { ok: false, ms: now() - started, error };
  } finally {
    clearTimeout(timer);
  }
}

export interface ReadinessReport {
  status: "ok" | "degraded";
  checks: Record<string, CheckResult>;
}

export function summarise(checks: Record<string, CheckResult>): ReadinessReport {
  return { status: Object.values(checks).every((c) => c.ok) ? "ok" : "degraded", checks };
}
