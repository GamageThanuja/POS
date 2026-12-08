import { deviceInfoSchema } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { deviceFromRequest } from "@/lib/server/auth/device";
import { HttpError, json, route } from "@/lib/server/http";
import { inTenant } from "@/lib/server/tenant";

export const dynamic = "force-dynamic";

/** This device: its status, binding and, while pairing, the registers and stations to choose from. */
export const GET = route("devices.me", async (req) => {
  const device = await deviceFromRequest(req);
  if (!device) throw new HttpError(401, "device_unknown", "This device is not registered.");
  const extra = await inTenant(device.tenantId, async (tx) => {
    const registers = await tx.execute<{ id: string; name: string }>(sql`
      select id, name from registers where outlet_id = ${device.outletId} and archived_at is null order by code`);
    const stations = await tx.execute<{ id: string; name: string }>(sql`
      select id, name from stations where outlet_id = ${device.outletId} and archived_at is null order by sort, code`);
    return { registers: [...registers], stations: [...stations] };
  });
  const pick = (list: { id: string; name: string }[], id: string | null) =>
    list.find((x) => x.id === id) ?? null;
  return json(
    deviceInfoSchema.parse({
      id: device.id,
      name: device.name,
      kind: device.kind,
      status: device.status,
      outlet: { id: device.outletId, name: device.outletName },
      register: pick(extra.registers, device.registerId),
      station: pick(extra.stations, device.stationId),
      ...(device.status === "pending" ? extra : {}),
      pairingExpiresAt: device.pairingExpiresAt?.toISOString() ?? null,
      lockedUntil:
        device.lockedUntil && device.lockedUntil > new Date()
          ? device.lockedUntil.toISOString()
          : null,
    }),
  );
});
