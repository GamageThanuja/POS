import { sql } from "drizzle-orm";
import { env } from "@/env.server";
import { getDb } from "@/lib/server/db";
import { runCheck } from "@/lib/server/health";

export const dynamic = "force-dynamic";

/**
 * System status for staff and support: database and realtime reachability.
 */
export const metadata = { title: "System status" };

export default async function StatusPage() {
  const [database, realtime] = await Promise.all([
    runCheck(() => getDb().db.execute(sql`select 1`)),
    runCheck(async () => {
      const res = await fetch(new URL("/health", env().REALTIME_INTERNAL_URL), {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("not ok");
    }),
  ]);
  const rows = [
    { name: "Database", result: database },
    { name: "Realtime", result: realtime },
  ];

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-3xl font-bold">Restaurant POS</h1>
        <p className="text-muted-foreground mt-1">System status</p>
      </div>
      <ul className="divide-border divide-y rounded-lg border">
        {rows.map(({ name, result }) => (
          <li key={name} className="flex min-h-14 items-center justify-between px-4">
            <span className="font-medium">{name}</span>
            <span
              className={
                result.ok
                  ? "rounded-full bg-green-700 px-3 py-1 text-sm font-semibold text-white"
                  : "rounded-full bg-red-700 px-3 py-1 text-sm font-semibold text-white"
              }
            >
              {result.ok
                ? `OK · ${result.ms} ms`
                : result.error === "timeout"
                  ? "Timeout"
                  : "Offline"}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
