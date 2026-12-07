import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { getDb } from "@/lib/server/db";
import { runCheck, summarise } from "@/lib/server/health";
import { requestLog } from "@/lib/server/log";

/** Readiness: database and realtime reachable. 503 when degraded. */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const report = summarise({
    database: await runCheck(() => getDb().db.execute(sql`select 1`)),
    realtime: await runCheck(async () => {
      const res = await fetch(new URL("/health", env().REALTIME_INTERNAL_URL), {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
    }),
  });
  if (report.status !== "ok") requestLog(req, "health.ready").warn({ report }, "not ready");
  return Response.json(report, {
    status: report.status === "ok" ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
}
