import { writeFileSync } from "node:fs";

/**
 * Writes the current time to `file` every `intervalMs` while the worker is
 * healthy. The Docker HEALTHCHECK fails when the file is older than a minute,
 * so a hung process is restarted without exposing a port.
 */
export function startHeartbeat(
  file: string,
  isHealthy: () => boolean,
  intervalMs = 15_000,
): () => void {
  const beat = () => {
    if (isHealthy()) writeFileSync(file, String(Date.now()));
  };
  beat();
  const timer = setInterval(beat, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Exit code for the healthcheck script: 0 when the beat is fresh. */
export function heartbeatAge(content: string | undefined, now = Date.now()): number {
  const t = Number(content);
  return Number.isFinite(t) && t > 0 ? now - t : Number.POSITIVE_INFINITY;
}
