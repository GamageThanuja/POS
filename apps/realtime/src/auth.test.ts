import { SEED_OUTLET_ID, SEED_TENANT_ID } from "@pos/db/seed-data";
import { resetTestDatabase, siblingDatabase } from "@pos/db/testing";
import { sha256 } from "@pos/security/tokens";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionAuthenticator } from "./auth";
import type { Authenticate } from "./server";

/** Integration: the handshake check against a seeded database (docs/plans/M2.md §4). */
const adminBase = process.env.TEST_DATABASE_URL;

describe.skipIf(!adminBase)("socket handshake authentication (integration)", () => {
  let owner: postgres.Sql;
  let app: postgres.Sql;
  let auth: Authenticate;
  const tok = (c: string) => c.repeat(43);
  const handshake = (cookie?: string) =>
    ({ headers: cookie ? { cookie } : {} }) as unknown as Parameters<Authenticate>[0];

  async function make(kind: "tablet" | "kds", device: string, session: string) {
    await owner.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
      const [station] = await tx<{ id: string }[]>`select id from stations order by code limit 1`;
      // Kitchen staff are exempt from the idle check (owner 2026-12-11), waiters are not.
      const [user] = await tx<{ id: string }[]>`
        select u.id from users u join roles r on r.id = u.role_id
        where u.status = 'active' and r.code = ${kind === "kds" ? "kitchen" : "waiter"} limit 1`;
      const [d] = await tx<{ id: string }[]>`
        insert into devices (tenant_id, outlet_id, kind, name, status, token_hash, station_id)
        values (${SEED_TENANT_ID}, ${SEED_OUTLET_ID}, ${kind}, ${kind}, 'active', ${sha256(tok(device))},
                ${kind === "kds" ? station!.id : null})
        returning id`;
      await tx`insert into sessions (tenant_id, user_id, device_id, token_hash, csrf_hash, expires_at)
               values (${SEED_TENANT_ID}, ${user!.id}, ${d!.id}, ${sha256(tok(session))}, ${Buffer.alloc(32)},
                       now() + interval '1 hour')`;
    });
  }

  beforeAll(async () => {
    const adminUrl = await siblingDatabase(adminBase!, "realtime");
    const { ownerUrl, appUrl } = await resetTestDatabase(adminUrl);
    owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
    app = postgres(appUrl, { max: 2, onnotice: () => {} });
    auth = sessionAuthenticator(app);
    await make("tablet", "a", "b");
    await make("kds", "c", "d");
  }, 60_000);

  afterAll(async () => {
    await owner?.end({ timeout: 5 });
    await app?.end({ timeout: 5 });
  });

  it("accepts an open session on its own device and derives the rooms from the device", async () => {
    const p = await auth(handshake(`pos_device=${tok("a")}; pos_session=${tok("b")}`));
    expect(p).toMatchObject({
      kind: "staff",
      tenantId: SEED_TENANT_ID,
      outletId: SEED_OUTLET_ID,
      stationIds: [],
    });
    const k = await auth(handshake(`pos_session=${tok("d")}; pos_device=${tok("c")}`));
    expect(k?.kind).toBe("kds");
    expect(k?.stationIds).toHaveLength(1);
  });

  it("refuses missing cookies, unknown sessions and a session presented by another device", async () => {
    expect(await auth(handshake())).toBeNull();
    expect(await auth(handshake(`pos_session=${tok("b")}`))).toBeNull();
    expect(await auth(handshake(`pos_device=${tok("a")}; pos_session=${tok("z")}`))).toBeNull();
    expect(await auth(handshake(`pos_device=${tok("c")}; pos_session=${tok("b")}`))).toBeNull();
  });

  it("refuses an idle staff session but keeps a kitchen screen connected", async () => {
    await owner.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
      await tx`update sessions set last_seen_at = now() - interval '20 minutes'`;
    });
    expect(await auth(handshake(`pos_device=${tok("a")}; pos_session=${tok("b")}`))).toBeNull();
    expect(await auth(handshake(`pos_device=${tok("c")}; pos_session=${tok("d")}`))).not.toBeNull();
  });

  it("refuses a revoked session", async () => {
    await owner.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${SEED_TENANT_ID}, true)`;
      await tx`update sessions set revoked_at = now()`;
    });
    expect(await auth(handshake(`pos_device=${tok("c")}; pos_session=${tok("d")}`))).toBeNull();
  });
});
