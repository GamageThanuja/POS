import "server-only";
import { createLogger, type Logger } from "@pos/config/logger";
import { REQUEST_ID_HEADER } from "@/lib/request-id";

export const log: Logger = createLogger({ name: "web" });

/** Child logger bound to the request's correlation id. Never logs headers or bodies. */
export function requestLog(req: Request, route: string): Logger {
  return log.child({ requestId: req.headers.get(REQUEST_ID_HEADER) ?? undefined, route });
}
