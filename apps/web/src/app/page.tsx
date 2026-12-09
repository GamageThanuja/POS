import { serverEnv } from "@pos/config/env";
import { redirect } from "next/navigation";
import { SessionProvider } from "@/components/session-provider";
import { pageSession } from "@/lib/server/auth/page";
import { toSessionInfo } from "@/lib/server/auth/session-info";
import { PosScreen } from "./pos/pos-screen";

export const dynamic = "force-dynamic";
export const metadata = { title: "POS" };

/** After the PIN, straight to the POS (docs/plans/POS1.md). No session: the PIN screen. */
export default async function Home() {
  const session = await pageSession();
  if (!session) redirect("/login");
  // The kitchen works on the kitchen display (W9, docs/plans/M6.md).
  if (session.user.role === "kitchen") redirect("/kds");
  return (
    <SessionProvider initial={toSessionInfo(session)}>
      <PosScreen realtimeUrl={serverEnv().REALTIME_PUBLIC_URL ?? null} />
    </SessionProvider>
  );
}
