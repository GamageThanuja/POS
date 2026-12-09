import { serverEnv } from "@pos/config/env";
import { checkPermission } from "@pos/core/auth";
import { redirect } from "next/navigation";
import { SessionProvider } from "@/components/session-provider";
import { pageSession } from "@/lib/server/auth/page";
import { loadMatrix } from "@/lib/server/auth/permissions";
import { toSessionInfo } from "@/lib/server/auth/session-info";
import { inTenant } from "@/lib/server/tenant";
import { KdsScreen } from "./kds-screen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Kitchen" };

/** W9 · Kitchen display (docs/plans/M6.md): kitchen staff, managers and the owner (kds.use). */
export default async function KdsPage() {
  const session = await pageSession();
  if (!session) redirect("/login");
  const allowed =
    (await inTenant(session.tenantId, async (tx) =>
      checkPermission(await loadMatrix(tx), session.user.role, "kds.use"),
    )) !== "deny";
  if (!allowed) redirect("/");
  return (
    <SessionProvider initial={toSessionInfo(session)}>
      <KdsScreen realtimeUrl={serverEnv().REALTIME_PUBLIC_URL ?? null} />
    </SessionProvider>
  );
}
