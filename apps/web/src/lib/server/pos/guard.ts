import "server-only";
import { checkPermission, type Permission } from "@pos/core/auth";
import { z } from "zod";
import { loadMatrix } from "../auth/permissions";
import { requireSession, type SessionCtx } from "../auth/session";
import { forbidden, HttpError, type RouteContext } from "../http";
import { inTenant } from "../tenant";

/**
 * The session, refused up front when the role can never do `permission`
 * (W18 "deny"), before the body is read. Limits and manager approvals are
 * checked by authorize() inside the action's own transaction.
 */
export async function sessionFor(req: Request, permission?: Permission): Promise<SessionCtx> {
  const s = await requireSession(req);
  if (permission) {
    const matrix = await inTenant(s.tenantId, (tx) => loadMatrix(tx));
    if (checkPermission(matrix, s.user.role, permission) === "deny")
      throw forbidden("Your role can't do this.");
  }
  return s;
}

const idSchema = z.uuid();

/** The [id] route parameter, which must be a UUID. */
export async function idParam(ctx: RouteContext, what = "Order"): Promise<string> {
  const id = (await ctx.params).id;
  if (!id || !idSchema.safeParse(id).success)
    throw new HttpError(404, "not_found", `${what} not found`);
  return id;
}
