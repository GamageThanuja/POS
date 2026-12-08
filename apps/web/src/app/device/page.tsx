import { redirect } from "next/navigation";
import { pageDevice } from "@/lib/server/auth/page";
import { PairingScreen } from "./pairing-screen";

export const dynamic = "force-dynamic";
export const metadata = { title: "Register this device" };

/** Device pairing (prompt §5.2): a new device asks to join, a manager approves with their PIN. */
export default async function DevicePage() {
  const device = await pageDevice();
  if (device?.status === "active") redirect("/login");
  return <PairingScreen hasPending={device?.status === "pending"} />;
}
