import "server-only";
import { BO_SESSION_COOKIE } from "@pos/contracts/auth";
import { cookies, headers } from "next/headers";
import { REQUEST_ID_HEADER } from "@/lib/request-id";
import { HttpError } from "../http";
import { adminFromToken, type AdminCtx } from "./session";

/** The back-office session for server-rendered /admin pages, or null. */
export async function pageAdmin(): Promise<AdminCtx | null> {
  try {
    return await adminFromToken(
      (await cookies()).get(BO_SESSION_COOKIE)?.value,
      (await headers()).get(REQUEST_ID_HEADER),
    );
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) return null;
    throw e;
  }
}
