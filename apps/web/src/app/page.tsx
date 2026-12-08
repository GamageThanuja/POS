import { redirect } from "next/navigation";
import { SessionProvider } from "@/components/session-provider";
import { pageSession } from "@/lib/server/auth/page";
import { toSessionInfo } from "@/lib/server/auth/session-info";
import { StartScreen } from "./start-screen";

export const dynamic = "force-dynamic";

/** Signed-in start page (docs/plans/M2.md decision 7). Unauthenticated devices go to the PIN screen. */
export default async function Home() {
  const session = await pageSession();
  if (!session) redirect("/login");
  return (
    <SessionProvider initial={await toSessionInfo(session)}>
      <StartScreen />
    </SessionProvider>
  );
}
