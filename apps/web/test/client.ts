import { APPROVAL_HEADER, CSRF_HEADER, DEVICE_COOKIE, SESSION_COOKIE } from "@pos/contracts/auth";
import { sql } from "drizzle-orm";
import { POST as enrol } from "@/app/api/devices/enrol/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { POST as approvals } from "@/app/api/approvals/route";
import { deviceFromToken } from "@/lib/server/auth/device";
import { resetRateLimits } from "@/lib/server/rate-limit";
import { inTenant } from "@/lib/server/tenant";

type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

export const routes = {
  enrol,
  login,
  logout,
  session,
  approvals,
};

export const HOST = "pos.test";

export interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Leave out the Origin header (cross-site / non-browser request). */
  noOrigin?: boolean;
  params?: Record<string, string>;
}

/**
 * A browser-like test client for route handlers: keeps the httpOnly cookies
 * the server sets and sends the CSRF token on mutations once logged in.
 */
export class TestClient {
  cookies = new Map<string, string>();
  csrf: string | undefined;
  ip = `10.0.0.${Math.floor(Math.random() * 250) + 1}`;

  async call(handler: Handler, path: string, opts: CallOptions = {}) {
    const method = opts.method ?? (opts.body === undefined ? "GET" : "POST");
    const headers: Record<string, string> = {
      host: HOST,
      "x-forwarded-for": this.ip,
      "x-request-id": crypto.randomUUID(),
      ...(opts.noOrigin ? {} : { origin: `http://${HOST}` }),
      ...(method !== "GET" ? { "content-type": "application/json" } : {}),
      ...(this.csrf && method !== "GET" ? { [CSRF_HEADER]: this.csrf } : {}),
      ...opts.headers,
    };
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    const req = new Request(`http://${HOST}${path}`, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(opts.body ?? {}),
    });
    const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [name, value] = pair!.split("=");
      if (/Max-Age=0/.test(c)) this.cookies.delete(name!);
      else this.cookies.set(name!, value!);
    }
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test assertions read arbitrary JSON
    const json = text ? (JSON.parse(text) as Record<string, any>) : {};
    return {
      status: res.status,
      json,
      headers: res.headers,
      setCookies: res.headers.getSetCookie(),
    };
  }

  get deviceToken() {
    return this.cookies.get(DEVICE_COOKIE);
  }
  get sessionToken() {
    return this.cookies.get(SESSION_COOKIE);
  }

  /** Enrols this client as a new terminal (POS1: no pairing). */
  async enrol() {
    const r = await this.call(enrol, "/api/devices/enrol", { body: {} });
    if (r.status !== 201) throw new Error(`enrol: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  }

  /**
   * Turns this client's device into another kind (a kitchen screen on the
   * first station, a tablet), as an administrator would until pairing returns.
   */
  async setKind(kind: "terminal" | "tablet" | "kds" | "phone") {
    const d = await deviceFromToken(this.deviceToken);
    if (!d) throw new Error("enrol first");
    await inTenant(d.tenantId, (tx) =>
      tx.execute(sql`
        update devices set kind = ${kind},
          register_id = case when ${kind} = 'terminal' then register_id end,
          station_id = case when ${kind} = 'kds'
            then (select id from stations where outlet_id = ${d.outletId} order by sort, code limit 1) end
        where id = ${d.id}`),
    );
  }

  async login(pin: string) {
    const r = await this.call(login, "/api/auth/login", { body: { pin } });
    if (r.status === 200) this.csrf = r.json.csrfToken;
    return r;
  }

  approve(body: Record<string, unknown>) {
    return this.call(approvals, "/api/approvals", { body });
  }

  withApproval(token: string) {
    return { [APPROVAL_HEADER]: token };
  }

  /**
   * Calls an approval-gated route the way W6 does: when the server answers
   * approval_required, gets a grant with `pin` for exactly `binding` and calls again.
   */
  async callApproved(
    handler: Handler,
    path: string,
    opts: CallOptions,
    binding: {
      permission: string;
      subjectType: string;
      subjectId: string | null;
      payload: unknown;
    },
    pin: string,
  ) {
    const first = await this.call(handler, path, opts);
    if (first.json.error?.code !== "approval_required") return first;
    const grant = await this.approve({ ...binding, context: {}, reasonCode: "Other", pin });
    if (grant.status !== 201)
      throw new Error(`approve: ${grant.status} ${JSON.stringify(grant.json)}`);
    return this.call(handler, path, {
      ...opts,
      headers: { ...opts.headers, ...this.withApproval(grant.json.approvalToken) },
    });
  }
}

export function freshLimits() {
  resetRateLimits();
}

/**
 * Owner 2026-12-10: an order is paid only once the kitchen has finished it.
 * Suites that test payments, not the kitchen, finish its cards first. The
 * kitchen flow itself is tested through the API in lib/server/kds/kds.test.ts.
 */
export async function finishKitchen(tenantId: string, orderId: string) {
  await inTenant(tenantId, (tx) =>
    tx.execute(sql`
      update kitchen_tickets
      set status = 'completed', accepted_at = coalesce(accepted_at, now()),
          ready_at = coalesce(ready_at, now()), completed_at = now(), version = version + 1
      where kind in ('new', 'addon') and status in ('new', 'cooking')
        and id in (select ktl.ticket_id from kitchen_ticket_lines ktl
                   join order_lines ol on ol.id = ktl.order_line_id where ol.order_id = ${orderId})`),
  );
}
