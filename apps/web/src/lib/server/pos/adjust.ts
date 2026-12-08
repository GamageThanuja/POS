import "server-only";
import { discountPercent } from "@pos/core/order";
import type { DiscountInput, LineInput } from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { authorize } from "../auth/permissions";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict } from "../http";
import { checkPriceList, priceListFor } from "./config";
import { lockOrder, notFound, orderLines, orderTotals, toDiscount } from "./orders";

/**
 * Changes to a running order's prices (URS §6, §10): manual discounts on a
 * line or the bill (FR-PRM-03), a line's price (FR-ORD-02), the price list
 * (FR-PRM-01), and the limit on open items (FR-ORD-23). Each one is checked
 * against the role's W18 rule; above the limit a manager approves exactly
 * this change (W6, FR-USR-05), bound to the payload the screen sent.
 */

async function bump(tx: Transaction, s: SessionCtx, orderId: string) {
  await tx.execute(
    sql`update orders set version = version + 1, updated_by = ${s.user.id} where id = ${orderId}`,
  );
}

/** FR-PRM-03: % or amount, on a line or the whole bill, with a reason; null removes it. */
export async function applyDiscount(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  orderId: string,
  input: DiscountInput,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const lines = await orderLines(tx, o.id);
  const discount = input.discount ? toDiscount(input.discount.kind, input.discount.value) : null;

  let base: bigint;
  if (input.lineId) {
    const line = lines.find((l) => l.id === input.lineId);
    if (!line) throw notFound("Line");
    if (line.status === "voided") throw conflict(`${line.name} is voided.`);
    if (line.parent_line_id) throw badRequest("Discount the combo, not one part of it.");
    const totals = await orderTotals(tx, s.outletId, o, lines);
    base = totals.lines.find((l) => l.id === line.id)?.grossMinor ?? 0n;
  } else {
    const totals = await orderTotals(tx, s.outletId, o, lines);
    base = totals.subtotalMinor - totals.lineDiscountMinor;
  }

  let approverId: string | null = null;
  if (discount) {
    if (discount.kind === "amount" && discount.amountMinor > base)
      throw badRequest("The discount is more than the amount it applies to.");
    ({ approverId } = await authorize(tx, s, req, {
      permission: "order.discount",
      subjectType: input.lineId ? "order_line" : "order",
      subjectId: input.lineId ?? o.id,
      context: { percent: discountPercent(discount, base) },
      payload: {
        orderId: o.id,
        lineId: input.lineId,
        discount: input.discount,
        reason: input.reason,
      },
    }));
  }

  const target = input.lineId ? sql`order_line_id = ${input.lineId}` : sql`order_line_id is null`;
  const [before] = await tx.execute<{ kind: string; value: string }>(sql`
    update discounts set removed_at = now(), updated_by = ${s.user.id}
    where order_id = ${o.id} and ${target} and removed_at is null
    returning kind, value`);
  if (input.discount) {
    await tx.execute(sql`
      insert into discounts (tenant_id, order_id, order_line_id, kind, value, reason_code, applied_by,
                             approved_by, created_by, updated_by)
      values (app_tenant_id(), ${o.id}, ${input.lineId}, ${input.discount.kind}, ${input.discount.value},
              ${input.reason}, ${s.user.id}, ${approverId}, ${s.user.id}, ${s.user.id})`);
  } else if (!before) {
    throw conflict("There is no discount to remove.");
  }
  if (input.lineId) {
    await tx.execute(sql`
      update order_lines set discount_kind = ${input.discount?.kind ?? null},
             discount_value = ${input.discount?.value ?? null},
             discount_reason = ${input.discount ? input.reason : null}, updated_by = ${s.user.id}
      where id = ${input.lineId}`);
  }
  await bump(tx, s, o.id);
  await writeAudit(tx, auditActor(s), {
    action: input.discount ? "order.discount_applied" : "order.discount_removed",
    entityType: input.lineId ? "order_line" : "order",
    entityId: input.lineId ?? o.id,
    approverId,
    before: before ?? null,
    after: input.discount
      ? { orderId: o.id, ...input.discount, reason: input.reason, baseMinor: base.toString() }
      : { orderId: o.id, reason: input.reason },
  });
}

/** FR-ORD-02: set a line's unit price (W18 "change price", a manager PIN for cashiers). */
export async function changeLinePrice(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  orderId: string,
  input: { version: number; lineId: string; unitPriceMinor: string; reason: string },
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const [line] = await tx.execute<{
    name: string;
    unit_price_minor: string;
    status: string;
    parent_line_id: string | null;
  }>(sql`
    select name, unit_price_minor::text, status, parent_line_id from order_lines
    where id = ${input.lineId} and order_id = ${o.id} for update`);
  if (!line) throw notFound("Line");
  if (line.status === "voided") throw conflict(`${line.name} is voided.`);
  if (line.parent_line_id) throw badRequest("Change the combo's price, not one part of it.");
  const { approverId } = await authorize(tx, s, req, {
    permission: "order.price_change",
    subjectType: "order_line",
    subjectId: input.lineId,
    context: { amountMinor: input.unitPriceMinor },
    payload: {
      orderId: o.id,
      lineId: input.lineId,
      unitPriceMinor: input.unitPriceMinor,
      reason: input.reason,
    },
  });
  await tx.execute(sql`
    update order_lines set unit_price_minor = ${input.unitPriceMinor}, price_overridden = true,
           updated_by = ${s.user.id}
    where id = ${input.lineId}`);
  await bump(tx, s, o.id);
  await writeAudit(tx, auditActor(s), {
    action: "order.price_changed",
    entityType: "order_line",
    entityId: input.lineId,
    approverId,
    before: { unitPriceMinor: line.unit_price_minor },
    after: { orderId: o.id, unitPriceMinor: input.unitPriceMinor, reason: input.reason },
  });
}

/**
 * FR-PRM-01: pick a price list for the order (null = back to the automatic
 * one). Menu lines not priced by hand are repriced: the list price replaces the
 * old list price and add-ons and combo extras are kept.
 */
export async function setPriceList(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  orderId: string,
  input: { version: number; priceListId: string | null },
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const next = input.priceListId
    ? await checkPriceList(tx, s.outletId, input.priceListId)
    : await priceListFor(tx, s.outletId, o.type);
  await authorize(tx, s, req, {
    permission: "order.price_list",
    subjectType: "order",
    subjectId: o.id,
    context: {},
    payload: { orderId: o.id, priceListId: input.priceListId },
  });
  const [cur] = await tx.execute<{ price_list_id: string | null }>(
    sql`select price_list_id from orders where id = ${o.id}`,
  );
  const prev = cur?.price_list_id ?? null;
  if (prev === next) return;
  // new unit = old unit − old base + new base, for lines still on list prices.
  await tx.execute(sql`
    update order_lines l
    set unit_price_minor = greatest(0, l.unit_price_minor
          - coalesce(old.price_minor, i.price_minor) + coalesce(new.price_minor, i.price_minor)),
        updated_by = ${s.user.id}
    from menu_items i
    left join price_list_items old on old.item_id = i.id and old.price_list_id = ${prev}
    left join price_list_items new on new.item_id = i.id and new.price_list_id = ${next}
    where l.order_id = ${o.id} and l.item_id = i.id and l.status <> 'voided'
      and l.parent_line_id is null and not l.price_overridden and not l.is_open_item`);
  await tx.execute(sql`
    update orders set price_list_id = ${next}, version = version + 1, updated_by = ${s.user.id}
    where id = ${o.id}`);
  await writeAudit(tx, auditActor(s), {
    action: "order.price_list_changed",
    entityType: "order",
    entityId: o.id,
    before: { priceListId: prev },
    after: { priceListId: next },
  });
}

/**
 * FR-ORD-23: open items within the role's price limit go straight through;
 * above it one manager approval covers the open items of this send, bound to
 * their ids, names and prices.
 */
export async function authorizeOpenItems(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  lines: readonly LineInput[],
): Promise<string | null> {
  const open = lines.filter((l) => l.open);
  if (open.length === 0) return null;
  const max = open.reduce((m, l) => {
    const p = BigInt(l.open!.priceMinor);
    return p > m ? p : m;
  }, 0n);
  const { approverId } = await authorize(tx, s, req, {
    permission: "order.open_item",
    subjectType: "order_line",
    subjectId: open[0]!.id,
    context: { amountMinor: max.toString() },
    payload: open.map((l) => ({ id: l.id, name: l.open!.name, priceMinor: l.open!.priceMinor })),
  });
  return approverId;
}
