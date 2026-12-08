import "server-only";
import { DEVICE_COOKIE, SESSION_COOKIE } from "@pos/contracts/auth";
import { cookies, headers } from "next/headers";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { HttpError } from "../http";
import { deviceFromToken, type DeviceCtx } from "./device";
import { sessionFromTokens, type SessionCtx } from "./session";

/** Device and session for server-rendered screens (the same checks as the API). */
export async function pageDevice(): Promise<DeviceCtx | null> {
  return deviceFromToken((await cookies()).get(DEVICE_COOKIE)?.value);
}

export async function pageSession(): Promise<SessionCtx | null> {
  const jar = await cookies();
  try {
    return await sessionFromTokens({
      session: jar.get(SESSION_COOKIE)?.value,
      device: jar.get(DEVICE_COOKIE)?.value,
      requestId: (await headers()).get(REQUEST_ID_HEADER),
    });
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) return null;
    throw e;
  }
}
