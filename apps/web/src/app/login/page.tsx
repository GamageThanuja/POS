import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { pageDevice, pageSession } from "@/lib/server/auth/page";
import { inTenant } from "@/lib/server/tenant";
import { LoginScreen } from "./login-screen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Enter your PIN" };

const KIND_LABEL = {
  terminal: "Terminal",
  tablet: "Tablet",
  phone: "Phone",
  kds: "Kitchen screen",
} as const;

/** W1 · Login and clock in (FR-USR-01, -02, -07). */
export default async function LoginPage() {
  const device = await pageDevice();
  if (!device || device.status !== "active") redirect("/device");
  if (await pageSession()) redirect("/");

  const info = await inTenant(device.tenantId, async (tx) => {
    const [reg] = device.registerId
      ? await tx.execute<{ name: string }>(
          sql`select name from registers where id = ${device.registerId}`,
        )
      : [];
    const [shift] = device.registerId
      ? await tx.execute<{ cashier: string }>(sql`
          select u.name as cashier from shifts s join users u on u.id = s.cashier_id
          where s.register_id = ${device.registerId} and s.status = 'open' limit 1`)
      : [];
    return { register: reg?.name ?? null, shiftCashier: shift?.cashier ?? null };
  });

  const where = info.register ?? device.name;
  const footer = [
    `${KIND_LABEL[device.kind]}: ${where}`,
    ...(device.registerId
      ? [info.shiftCashier ? `Shift open: ${info.shiftCashier}` : "No shift open"]
      : []),
  ].join(" · ");

  return (
    <LoginScreen
      outletName={device.outletName}
      footer={footer}
      lockedUntil={
        device.lockedUntil && device.lockedUntil > new Date()
          ? device.lockedUntil.toISOString()
          : null
      }
    />
  );
}
