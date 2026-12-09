import "server-only";
import { milliToQuantity, quantityToMilli } from "@pos/core/order";
import { computeRefund, type RefundableBill, type RefundError } from "@pos/core/refund";
import type {
  PaidBillSummary,
  RefundSlipView,
  ReturnableBillView,
  ReturnInput,
} from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { authorize } from "../auth/permissions";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict } from "../http";
import { notFound, openDay, orderLabel } from "./orders";

/**
 * Returns of paid bills (docs/plans/RET1.md; URS §11 "Refund (full or chosen
 * lines)", FR-VOID-02, -04; FR-USR-06). Every return needs a manager PIN,
 * even a manager's own (owner decision 2026-12-09). The amounts come from
 * @pos/core/refund, which reverses income, service charge, tax and rounding
 * by share (owner decision 2026-12-08). The money goes back by the method the
 * cashier picks; it is recorded, not processed (CLAUDE.md rule 7).
 */

const trimQty = (q: string) => (q.includes(".") ? q.replace(/\.?0+$/, "") : q);

/** Paid bills for the Returns list: the latest, or those matching a bill or order number; optionally one order type. */
export async function listPaidBills(
  tx: Transaction,
  outletId: string,
  q: string,
  type: PaidBillSummary["type"] | null = null,
): Promise<PaidBillSummary[]> {
  const term = q.trim();
  const rows = await tx.execute<{
    id: string;
    number: string;
    order_number: number;
    type: PaidBillSummary["type"];
    table_name: string | null;
    customer_name: string | null;
    paid_at: Date | string;
    total_minor: string;
    refunded_minor: string;
  }>(sql`
    select b.id, b.number, o.number as order_number, o.type, t.name as table_name, o.customer_name,
           b.paid_at, b.total_minor::text,
           coalesce((select sum(r.amount_minor) from refunds r where r.bill_id = b.id), 0)::text
             as refunded_minor
    from bills b
    join orders o on o.id = b.order_id
    left join dining_tables t on t.id = o.table_id
    where b.outlet_id = ${outletId} and b.kind = 'final' and b.status = 'paid'
      ${type ? sql`and o.type = ${type}` : sql``}
      ${
        term
          ? sql`and (b.number ilike ${`%${term}%`} or o.number::text = ${term}
                     or o.customer_name ilike ${`%${term}%`} or t.name ilike ${term})`
          : sql``
      }
    order by b.paid_at desc
    limit 50`);
  return rows.map((r) => ({
    billId: r.id,
    number: r.number,
    orderNumber: r.order_number,
    type: r.type,
    label: orderLabel({ ...r, number: r.order_number }),
    paidAt: new Date(r.paid_at).toISOString(),
    totalMinor: r.total_minor,
    refundedMinor: r.refunded_minor,
  }));
}

type BillRow = {
  id: string;
  number: string;
  order_number: number;
  type: PaidBillSummary["type"];
  table_name: string | null;
  customer_name: string | null;
  paid_at: Date | string;
  total_minor: string;
  delivery_charge_minor: string;
  rounding_minor: string;
};

async function paidBill(
  tx: Transaction,
  outletId: string,
  billId: string,
  lock: boolean,
): Promise<BillRow> {
  const [b] = await tx.execute<BillRow>(sql`
    select b.id, b.number, o.number as order_number, o.type, t.name as table_name, o.customer_name,
           b.paid_at, b.total_minor::text, b.delivery_charge_minor::text, b.rounding_minor::text
    from bills b
    join orders o on o.id = b.order_id
    left join dining_tables t on t.id = o.table_id
    where b.id = ${billId} and b.outlet_id = ${outletId} and b.kind = 'final' and b.status = 'paid'
    ${lock ? sql`for update of b` : sql``}`);
  if (!b) throw notFound("Paid bill");
  return b;
}

type LineRow = ReturnableBillView["lines"][number] & { hasDetail: boolean };

async function billLines(tx: Transaction, billId: string): Promise<LineRow[]> {
  const rows = await tx.execute<{
    id: string;
    parent_id: string | null;
    name: string;
    quantity: string;
    refunded_quantity: string;
    unit_price_minor: string;
    net_minor: string;
    service_charge_minor: string;
    tax_detail: Record<string, string> | null;
    report_group: string;
    addons: string[];
  }>(sql`
    select bl.id, pbl.id as parent_id, bl.name, bl.quantity::text, bl.unit_price_minor::text,
           coalesce((select sum(rl.quantity) from refund_lines rl where rl.bill_line_id = bl.id), 0)::numeric(18, 3)::text
             as refunded_quantity,
           bl.net_minor::text, bl.service_charge_minor::text, bl.tax_detail, bl.report_group,
           coalesce((select array_agg(a.name order by a.id) from order_line_addons a
                     where a.line_id = bl.order_line_id), '{}') as addons
    from bill_lines bl
    join order_lines ol on ol.id = bl.order_line_id
    left join bill_lines pbl on pbl.bill_id = bl.bill_id and pbl.order_line_id = ol.parent_line_id
    where bl.bill_id = ${billId}
    order by ol.sort, ol.created_at, bl.id`);
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    name: r.name,
    quantity: trimQty(r.quantity),
    refundedQuantity: trimQty(r.refunded_quantity),
    unitPriceMinor: r.unit_price_minor,
    netMinor: r.net_minor,
    serviceChargeMinor: r.service_charge_minor,
    taxMinor: r.tax_detail ?? {},
    reportGroup: r.report_group,
    addons: r.addons,
    hasDetail: r.tax_detail !== null,
  }));
}

async function inclusiveTaxIds(tx: Transaction, billId: string): Promise<string[]> {
  const rows = await tx.execute<{ tax_id: string }>(
    sql`select tax_id from bill_taxes where bill_id = ${billId} and inclusive`,
  );
  return rows.map((r) => r.tax_id);
}

const BLOCKED_NO_DETAIL =
  "This bill was paid before returns were added and has more than one tax. Ask the owner to correct it in the back office.";

/** A paid bill opened for a return. */
export async function loadReturnable(
  tx: Transaction,
  outletId: string,
  billId: string,
): Promise<ReturnableBillView> {
  const b = await paidBill(tx, outletId, billId, false);
  const lines = await billLines(tx, b.id);
  const paidWith = await tx.execute<{
    method_id: string;
    method: string;
    amount_minor: string;
  }>(sql`
    select p.method_id, m.name as method, sum(p.amount_minor)::text as amount_minor
    from payments p join payment_methods m on m.id = p.method_id
    where p.bill_id = ${b.id}
    group by p.method_id, m.name
    order by sum(p.amount_minor) desc`);
  const refundIds = await tx.execute<{ id: string }>(
    sql`select id from refunds where bill_id = ${b.id} order by at, id`,
  );
  const returns = [];
  for (const r of refundIds) returns.push(await loadRefundSlip(tx, outletId, r.id));
  return {
    billId: b.id,
    number: b.number,
    orderNumber: b.order_number,
    label: orderLabel({ ...b, number: b.order_number }),
    paidAt: new Date(b.paid_at).toISOString(),
    totalMinor: b.total_minor,
    refundedMinor: returns.reduce((a, r) => a + BigInt(r.amountMinor), 0n).toString(),
    blocked: lines.every((l) => l.hasDetail) ? null : BLOCKED_NO_DETAIL,
    lines: lines.map((l) => ({
      id: l.id,
      parentId: l.parentId,
      name: l.name,
      quantity: l.quantity,
      refundedQuantity: l.refundedQuantity,
      unitPriceMinor: l.unitPriceMinor,
      netMinor: l.netMinor,
      serviceChargeMinor: l.serviceChargeMinor,
      taxMinor: l.taxMinor,
      reportGroup: l.reportGroup,
      addons: l.addons,
    })),
    inclusiveTaxIds: await inclusiveTaxIds(tx, b.id),
    deliveryChargeMinor: b.delivery_charge_minor,
    roundingMinor: b.rounding_minor,
    paidWith: paidWith.map((p) => ({
      methodId: p.method_id,
      method: p.method,
      amountMinor: p.amount_minor,
    })),
    returns,
  };
}

function refundErrorText(e: RefundError, names: Map<string, string>): string {
  const name = (id: string) => names.get(id) ?? "That item";
  switch (e.code) {
    case "EMPTY":
      return "Choose what is being returned";
    case "ZERO":
      return "Nothing to give back: these items cost nothing";
    case "UNKNOWN_LINE":
      return "An item isn't on this bill. Reload.";
    case "NOT_TOP_LEVEL":
      return `${name(e.lineId)} is part of a combo: return the combo`;
    case "DUPLICATE_LINE":
      return `${name(e.lineId)} is listed twice`;
    case "BAD_QUANTITY":
      return `${name(e.lineId)}: enter how many`;
    case "TOO_MUCH":
      return `${name(e.lineId)}: only ${trimQty(milliToQuantity(e.leftMilli))} left to return`;
  }
}

/**
 * Records a return in one transaction: the refund and its lines, the audit row
 * with the approver. Idempotent on the client's id (rule 8).
 */
export async function createReturn(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  billId: string,
  input: ReturnInput,
): Promise<string> {
  const [done] = await tx.execute<{ id: string; bill_id: string }>(
    sql`select id, bill_id from refunds where client_id = ${input.clientId}`,
  );
  if (done) {
    if (done.bill_id !== billId) throw conflict("This return was already used for another bill.");
    return done.id;
  }

  const b = await paidBill(tx, s.outletId, billId, true);
  const lines = await billLines(tx, b.id);
  if (!lines.every((l) => l.hasDetail)) throw conflict(BLOCKED_NO_DETAIL);

  const [method] = await tx.execute<{
    id: string;
    name: string;
    code: string;
    reference_mode: "none" | "last4" | "reference";
  }>(sql`
    select id, name, code, reference_mode from payment_methods
    where id = ${input.methodId} and outlet_id = ${s.outletId}
      and active and feature_flag is null and kind <> 'credit'`);
  if (!method) throw badRequest("That payment method isn't available");
  if (method.reference_mode === "last4" && !input.cardLast4)
    throw badRequest(`${method.name}: enter the last 4 digits`);
  if (method.reference_mode === "reference" && !input.reference)
    throw badRequest(`${method.name}: enter the reference`);

  const bill: RefundableBill = {
    lines: lines.map((l) => ({
      id: l.id,
      parentId: l.parentId,
      qtyMilli: quantityToMilli(l.quantity),
      refundedQtyMilli: quantityToMilli(l.refundedQuantity),
      netMinor: BigInt(l.netMinor),
      serviceChargeMinor: BigInt(l.serviceChargeMinor),
      taxMinor: Object.fromEntries(Object.entries(l.taxMinor).map(([id, v]) => [id, BigInt(v)])),
      reportGroup: l.reportGroup,
    })),
    inclusiveTaxIds: await inclusiveTaxIds(tx, b.id),
    deliveryChargeMinor: BigInt(b.delivery_charge_minor),
    roundingMinor: BigInt(b.rounding_minor),
  };
  const result = computeRefund(
    bill,
    input.lines.map((l) => ({ lineId: l.billLineId, qtyMilli: quantityToMilli(l.quantity) })),
  );
  if (!result.ok)
    throw conflict(refundErrorText(result.error, new Map(lines.map((l) => [l.id, l.name]))));
  const r = result.value;

  // W6: a manager PIN for every return (FR-USR-06; owner decision 2026-12-09).
  const { approverId } = await authorize(tx, s, req, {
    permission: "bill.refund",
    subjectType: "bill",
    subjectId: b.id,
    context: {},
    payload: {
      billId: b.id,
      clientId: input.clientId,
      lines: input.lines,
      methodId: input.methodId,
      reason: input.reason,
    },
  });

  const dayId = await openDay(tx, s.outletId, s.user.id);
  const cardLast4 = method.reference_mode === "last4" ? (input.cardLast4 ?? null) : null;
  const reference = method.reference_mode === "reference" ? (input.reference ?? null) : null;
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into refunds (tenant_id, outlet_id, bill_id, business_day_id, method_id, amount_minor, delivery_minor,
                         reason_code, card_last4, reference, client_id, requested_by, approved_by,
                         created_by, updated_by)
    values (app_tenant_id(), ${s.outletId}, ${b.id}, ${dayId}, ${method.id}, ${r.amountMinor}, ${r.deliveryMinor},
            ${input.reason}, ${cardLast4}, ${reference}, ${input.clientId}, ${s.user.id}, ${approverId},
            ${s.user.id}, ${s.user.id})
    returning id`);
  const refundId = row!.id;
  for (const l of r.lines) {
    await tx.execute(sql`
      insert into refund_lines (tenant_id, refund_id, bill_line_id, quantity, net_minor, service_charge_minor,
                                tax_minor, rounding_minor, created_by, updated_by)
      values (app_tenant_id(), ${refundId}, ${l.lineId}, ${milliToQuantity(l.qtyMilli)}, ${l.netMinor},
              ${l.serviceChargeMinor},
              ${JSON.stringify(Object.fromEntries(Object.entries(l.taxMinor).map(([id, v]) => [id, v.toString()])))}::jsonb,
              ${l.roundingMinor}, ${s.user.id}, ${s.user.id})`);
  }
  await writeAudit(tx, auditActor(s), {
    action: "bill.refunded",
    entityType: "bill",
    entityId: b.id,
    approverId,
    after: {
      refundId,
      bill: b.number,
      amountMinor: r.amountMinor,
      method: method.code,
      reason: input.reason,
      complete: r.complete,
      lines: input.lines,
    },
  });
  return refundId;
}

/** A return as printed on the refund slip. */
export async function loadRefundSlip(
  tx: Transaction,
  outletId: string,
  refundId: string,
): Promise<RefundSlipView> {
  const [r] = await tx.execute<{
    id: string;
    bill_number: string;
    order_number: number;
    type: PaidBillSummary["type"];
    table_name: string | null;
    customer_name: string | null;
    outlet_name: string;
    address: string;
    phone: string;
    at: Date | string;
    method: string;
    amount_minor: string;
    delivery_minor: string;
    card_last4: string | null;
    reference: string | null;
    reason: string;
    requested_by: string;
    approved_by: string | null;
  }>(sql`
    select r.id, b.number as bill_number, o.number as order_number, o.type, t.name as table_name,
           o.customer_name, ou.name as outlet_name, ou.address, ou.phone, r.at, m.name as method,
           r.amount_minor::text, r.delivery_minor::text, r.card_last4, r.reference, r.reason_code as reason,
           ru.name as requested_by, au.name as approved_by
    from refunds r
    join bills b on b.id = r.bill_id
    join orders o on o.id = b.order_id
    left join dining_tables t on t.id = o.table_id
    join outlets ou on ou.id = r.outlet_id
    join payment_methods m on m.id = r.method_id
    join users ru on ru.id = r.requested_by
    left join users au on au.id = r.approved_by
    where r.id = ${refundId} and r.outlet_id = ${outletId}`);
  if (!r) throw notFound("Return");
  // A combo's parts are folded into their combo, as on the bill.
  const lines = await tx.execute<{ name: string; quantity: string; amount_minor: string }>(sql`
    with rl as (
      select coalesce(pbl.id, bl.id) as line_id, bl.id = coalesce(pbl.id, bl.id) as is_top, rl.quantity,
             rl.net_minor + rl.service_charge_minor + rl.rounding_minor
               + coalesce((select sum(v::bigint) from jsonb_each_text(rl.tax_minor) as x(k, v)
                           join bill_taxes bt on bt.bill_id = bl.bill_id and bt.tax_id::text = x.k
                           where not bt.inclusive), 0) as amount
      from refund_lines rl
      join bill_lines bl on bl.id = rl.bill_line_id
      join order_lines ol on ol.id = bl.order_line_id
      left join bill_lines pbl on pbl.bill_id = bl.bill_id and pbl.order_line_id = ol.parent_line_id
      where rl.refund_id = ${r.id}
    )
    select bl.name, max(rl.quantity) filter (where rl.is_top)::text as quantity,
           sum(rl.amount)::text as amount_minor
    from rl join bill_lines bl on bl.id = rl.line_id join order_lines ol on ol.id = bl.order_line_id
    group by bl.id, bl.name, ol.sort, ol.created_at
    order by ol.sort, ol.created_at`);
  const [parts] = await tx.execute<{ service_charge_minor: string; rounding_minor: string }>(sql`
    select coalesce(sum(service_charge_minor), 0)::text as service_charge_minor,
           coalesce(sum(rounding_minor), 0)::text as rounding_minor
    from refund_lines where refund_id = ${r.id}`);
  const taxes = await tx.execute<{ name: string; amount_minor: string }>(sql`
    select bt.name, sum(x.v::bigint)::text as amount_minor
    from refund_lines rl
    join bill_lines bl on bl.id = rl.bill_line_id
    cross join lateral jsonb_each_text(rl.tax_minor) as x(k, v)
    join bill_taxes bt on bt.bill_id = bl.bill_id and bt.tax_id::text = x.k
    where rl.refund_id = ${r.id}
    group by bt.name
    having sum(x.v::bigint) <> 0
    order by bt.name`);
  return {
    refundId: r.id,
    billNumber: r.bill_number,
    orderNumber: r.order_number,
    label: orderLabel({ ...r, number: r.order_number }),
    outlet: { name: r.outlet_name, address: r.address || null, phone: r.phone || null },
    at: new Date(r.at).toISOString(),
    method: r.method,
    amountMinor: r.amount_minor,
    cardLast4: r.card_last4,
    reference: r.reference,
    reason: r.reason,
    requestedBy: r.requested_by,
    approvedBy: r.approved_by,
    lines: lines.map((l) => ({
      name: l.name,
      quantity: trimQty(l.quantity),
      amountMinor: l.amount_minor,
    })),
    serviceChargeMinor: parts!.service_charge_minor,
    taxes: taxes.map((t) => ({ name: t.name, amountMinor: t.amount_minor })),
    deliveryMinor: r.delivery_minor,
    roundingMinor: parts!.rounding_minor,
  };
}
