import { APPROVAL_HEADER, CSRF_HEADER, DEVICE_COOKIE, SESSION_COOKIE } from "@pos/contracts/auth";
import { POST as approveDevice } from "@/app/api/devices/approve/route";
import { GET as me } from "@/app/api/devices/me/route";
import { GET as outlets } from "@/app/api/devices/outlets/route";
import { POST as register } from "@/app/api/devices/register/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { POST as clock } from "@/app/api/clock/route";
import { POST as approvals } from "@/app/api/approvals/route";
import { resetRateLimits } from "@/lib/server/rate-limit";

type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

export const routes = {
  approveDevice,
  me,
  outlets,
  register,
  login,
  logout,
  session,
  clock,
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

  /** Pairs this client as a new device, approved by `approverPin`. */
  async pair(
    outletId: string,
    kind: "terminal" | "tablet" | "kds" | "phone",
    approverPin = "2222",
    name = `Test ${kind}`,
  ) {
    const r = await this.call(register, "/api/devices/register", {
      body: { outletId, name, kind },
    });
    if (r.status !== 201) throw new Error(`register: ${r.status} ${JSON.stringify(r.json)}`);
    const info = await this.call(me, "/api/devices/me");
    const body: Record<string, string> = { pin: approverPin };
    if (kind === "terminal") body.registerId = info.json.registers[0].id;
    if (kind === "kds") body.stationId = info.json.stations[0].id;
    const a = await this.call(approveDevice, "/api/devices/approve", { body });
    if (a.status !== 200) throw new Error(`approve: ${a.status} ${JSON.stringify(a.json)}`);
    return info.json;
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
}

export function freshLimits() {
  resetRateLimits();
}
