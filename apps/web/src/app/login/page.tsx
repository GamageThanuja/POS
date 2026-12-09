import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { pageDevice, pageSession } from "@/lib/server/auth/page";
import { getDb } from "@/lib/server/db";
import { LoginScreen } from "./login-screen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Enter your PIN" };

/**
 * W1 · PIN login (FR-USR-01). POS1 (owner, 2026-12-08): the PIN is the only
 * start-up step; no pairing and no clock in. A browser without a device is
 * enrolled when the first PIN is entered (docs/plans/POS1.md §1).
 */
export default async function LoginPage() {
  if (await pageSession()) redirect("/");
  const device = await pageDevice();
  const active = device?.status === "active" ? device : null;

  if (!active) {
    const [outlet] = await getDb().db.execute<{ name: string }>(
      sql`select name from auth_outlet_directory() limit 1`,
    );
    return (
      <LoginScreen
        outletName={outlet?.name ?? "Restaurant POS"}
        enrolled={false}
        lockedUntil={null}
      />
    );
  }

  return (
    <LoginScreen
      outletName={active.outletName}
      enrolled
      lockedUntil={
        active.lockedUntil && active.lockedUntil > new Date()
          ? active.lockedUntil.toISOString()
          : null
      }
    />
  );
}
