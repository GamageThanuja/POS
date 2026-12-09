import "server-only";
import { formatBillNumber } from "@pos/core/numbering";
import { settle, type MethodKind } from "@pos/core/payment";
import type { PayInput, ReceiptView } from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { preparingOrders } from "../kds/kds";
import { writeAudit } from "../audit";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict, HttpError } from "../http";
import { amountsFromTotals, insertBill, openSplitParts, type BillAmounts } from "./bills";
import {
  freeTable,
  lockOrder,
  notFound,
  openDay,
  orderLabel,
  orderLines,
  orderTotals,
  totalsView,
} from "./orders";

/**
 * Payment (W11; FR-BIL-05..-08, -13; CLAUDE.md rules 7, 8, 9). One request
 * settles the whole order: a final bill numbered per register, its lines and
 * taxes, the payments, and the order closed, all in one transaction.
 * Payments are recorded, not processed: a card keeps its last 4 digits only.
 */

type Method = {
  id: string;
  code: string;
  name: string;
  kind: MethodKind;
  reference_mode: "none" | "last4" | "reference";
};

export async function payOrder(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: PayInput,
): Promise<string> {
  // A retried payment returns the bill it already made (rule 8).
  const [done] = await tx.execute<{ id: string; order_id: string }>(
    sql`select id, order_id from bills where client_id = ${input.clientId}`,
  );
  if (done) {
    if (done.order_id !== orderId)
      throw conflict("This payment was already used for another order.");
    return done.id;
  }

  if (!s.device.registerId)
    throw new HttpError(409, "conflict", "Payments are taken on a counter terminal.");
  const o = await lockOrder(tx, s, orderId, input.version, { split: true });
  // Owner 2026-12-10: only an order the kitchen has finished can be paid.
  if ((await preparingOrders(tx, [o.id])).size > 0)
    throw conflict(
      `The kitchen is still preparing order ${o.number}. Take payment once it is ready.`,
    );
  const parts = await openSplitParts(tx, o.id);

  // What is being paid: one part of a split (FR-BIL-02, -03) or the whole order.
  let due: bigint;
  let part: { id: string; split_part: number } | null = null;
  let whole: BillAmounts | null = null;
  if (input.billId) {
    const p = parts.find((x) => x.id === input.billId);
    if (!p) throw conflict("That part is already paid or no longer exists. Reloaded.");
    part = p;
    due = BigInt(p.total_minor);
  } else {
    if (parts.length > 0) throw conflict("The bill is split: pay each part.");
    const lines = await orderLines(tx, o.id);
    const live = lines.filter((l) => l.status !== "voided");
    if (live.length === 0)
      throw conflict("There is nothing to pay on this order. Void it instead.");
    whole = amountsFromTotals(await orderTotals(tx, s.outletId, o, lines), live);
    due = whole.totalMinor;
  }

  const methodIds = [...new Set(input.tenders.map((t) => t.methodId))];
  const methods = await tx.execute<Method>(sql`
    select id, code, name, kind, reference_mode from payment_methods
    where id = any(${sql.param(methodIds)}::uuid[]) and outlet_id = ${s.outletId}
      and active and feature_flag is null and kind <> 'credit'`);
  const byId = new Map(methods.map((m) => [m.id, m]));

  const tenders = input.tenders.map((t) => {
    const m = byId.get(t.methodId);
    if (!m) throw badRequest("That payment method isn't available");
    const amount = BigInt(t.amountMinor);
    if (amount <= 0n) throw badRequest(`${m.name}: enter an amount`);
    if (m.reference_mode === "last4" && !t.cardLast4)
      throw badRequest(`${m.name}: enter the last 4 digits`);
    if (m.reference_mode === "reference" && !t.reference)
      throw badRequest(`${m.name}: enter the reference`);
    return {
      method: m,
      amount,
      cardLast4: m.reference_mode === "last4" ? (t.cardLast4 ?? null) : null,
      reference: m.reference_mode === "reference" ? (t.reference ?? null) : null,
    };
  });
  if (tenders.filter((t) => t.method.kind === "cash").length > 1)
    throw badRequest("Enter cash once, as the total handed over");

  const settled = settle(
    due,
    tenders.map((t) => ({ methodCode: t.method.code, kind: t.method.kind, amountMinor: t.amount })),
  );
  if (!settled.ok)
    throw badRequest(
      settled.error.code === "NON_CASH_EXCEEDS_DUE"
        ? "Card and other non-cash payments can't be more than the amount due"
        : "Amounts can't be negative",
    );
  if (!settled.value.complete) throw badRequest("The payments don't cover the total yet");
  const cash = tenders.find((t) => t.method.kind === "cash");
  if (cash && settled.value.cashAppliedMinor === 0n)
    throw badRequest("Cash isn't needed: the other payments already cover the total");

  await openDay(tx, s.outletId, s.user.id);
  const [reg] = await tx.execute<{ bill_prefix: string }>(
    sql`select bill_prefix from registers where id = ${s.device.registerId}`,
  );
  const [seq] = await tx.execute<{ n: number }>(
    sql`select app_next_number(${s.device.registerId}, 'bill') as n`,
  );
  const number = formatBillNumber(reg!.bill_prefix, seq!.n);

  let billId: string;
  if (part) {
    // The unpaid part becomes the final bill (FR-BIL-13: numbered when paid).
    await tx.execute(sql`
      update bills set kind = 'final', number = ${number}, status = 'paid', paid_at = now(),
             register_id = ${s.device.registerId}, issued_by = ${s.user.id}, client_id = ${input.clientId},
             updated_by = ${s.user.id}
      where id = ${part.id}`);
    billId = part.id;
  } else {
    await tx.execute(sql`
      update bills set status = 'replaced', updated_by = ${s.user.id}
      where order_id = ${o.id} and kind = 'pre_bill' and status = 'open'`);
    billId = await insertBill(tx, s, o, whole!, {
      kind: "final",
      status: "paid",
      number,
      registerId: s.device.registerId,
      clientId: input.clientId,
      splitPart: null,
    });
  }

  for (const t of tenders) {
    const isCash = t.method.kind === "cash";
    const applied = isCash ? settled.value.cashAppliedMinor : t.amount;
    const change = isCash ? settled.value.changeMinor : 0n;
    await tx.execute(sql`
      insert into payments (tenant_id, outlet_id, bill_id, method_id, amount_minor, tendered_minor, change_minor,
                            reference, card_last4, taken_by, created_by, updated_by)
      values (app_tenant_id(), ${s.outletId}, ${billId}, ${t.method.id}, ${applied}, ${t.amount}, ${change},
              ${t.reference}, ${t.cardLast4}, ${s.user.id}, ${s.user.id}, ${s.user.id})`);
  }

  // The order closes when nothing is left to pay (FR-BIL-10).
  const left = part ? parts.filter((p) => p.id !== part.id).length : 0;
  if (left === 0) {
    await tx.execute(sql`
      update orders set status = 'paid', closed_at = now(), version = version + 1, updated_by = ${s.user.id}
      where id = ${o.id}`);
    await freeTable(tx, s, o);
  } else {
    await tx.execute(sql`
      update orders set version = version + 1, updated_by = ${s.user.id} where id = ${o.id}`);
  }
  await writeAudit(tx, auditActor(s), {
    action: "bill.paid",
    entityType: "bill",
    entityId: billId,
    after: {
      number,
      order: o.number,
      ...(part ? { splitPart: part.split_part, partsLeft: left } : {}),
      totalMinor: due,
      changeMinor: settled.value.changeMinor,
      methods: tenders.map((t) => ({ code: t.method.code, amountMinor: t.amount })),
    },
  });
  return billId;
}

/** The paid bill as shown and printed after payment (P1 layout, on screen for now). */
export async function loadReceipt(
  tx: Transaction,
  outletId: string,
  billId: string,
): Promise<ReceiptView> {
  const [b] = await tx.execute<{
    id: string;
    kind: "pre_bill" | "final";
    number: string | null;
    split_part: number | null;
    split_of: number | null;
    order_number: number;
    type: ReceiptView["type"];
    table_name: string | null;
    customer_name: string | null;
    outlet_name: string;
    address: string;
    phone: string;
    footer: string;
    register: string | null;
    cashier: string;
    paid_at: Date | string | null;
    subtotal_minor: string;
    discount_minor: string;
    service_charge_minor: string;
    exclusive_tax_minor: string;
    delivery_charge_minor: string;
    rounding_minor: string;
    total_minor: string;
  }>(sql`
    select b.id, b.kind, b.number, b.split_part,
           case when b.split_part is null then null else
             (select count(*)::int from bills x where x.order_id = b.order_id and x.split_part is not null
                and x.status in ('open', 'paid')) end as split_of,
           o.number as order_number, o.type, t.name as table_name, o.customer_name,
           ou.name as outlet_name, ou.address, ou.phone, ou.bill_footer as footer, r.name as register,
           u.name as cashier, b.paid_at,
           b.subtotal_minor::text as subtotal_minor, b.discount_minor::text as discount_minor,
           b.service_charge_minor::text as service_charge_minor,
           b.exclusive_tax_minor::text as exclusive_tax_minor,
           b.delivery_charge_minor::text as delivery_charge_minor,
           b.rounding_minor::text as rounding_minor, b.total_minor::text as total_minor
    from bills b
    join orders o on o.id = b.order_id
    left join dining_tables t on t.id = o.table_id
    join outlets ou on ou.id = b.outlet_id
    left join registers r on r.id = b.register_id
    join users u on u.id = b.issued_by
    where b.id = ${billId} and b.outlet_id = ${outletId}`);
  if (!b) throw notFound("Bill");
  const lines = await tx.execute<{
    name: string;
    quantity: string;
    unit_price_minor: string;
    gross_minor: string;
    discount_minor: string;
    addons: string[];
  }>(sql`
    select bl.name, bl.quantity::text as quantity, bl.unit_price_minor::text as unit_price_minor,
           bl.gross_minor::text as gross_minor, bl.discount_minor::text as discount_minor,
           coalesce((select array_agg(a.name order by a.id) from order_line_addons a
                     where a.line_id = bl.order_line_id), '{}')
           || coalesce((select array_agg(c.name order by c.sort) from order_lines c
                        where c.parent_line_id = bl.order_line_id and c.status <> 'voided'), '{}') as addons
    from bill_lines bl join order_lines ol on ol.id = bl.order_line_id
    where bl.bill_id = ${b.id} and ol.parent_line_id is null
    order by ol.sort, ol.created_at`);
  const taxes = await tx.execute<{
    tax_id: string;
    name: string;
    inclusive: boolean;
    amount_minor: string;
  }>(sql`
    select tax_id, name, inclusive, amount_minor::text as amount_minor
    from bill_taxes where bill_id = ${b.id} order by name`);
  const payments = await tx.execute<{
    method: string;
    amount_minor: string;
    tendered_minor: string;
    change_minor: string;
    card_last4: string | null;
    reference: string | null;
  }>(sql`
    select m.name as method, p.amount_minor::text as amount_minor, p.tendered_minor::text as tendered_minor,
           p.change_minor::text as change_minor, p.card_last4, p.reference
    from payments p join payment_methods m on m.id = p.method_id
    where p.bill_id = ${b.id} order by p.at, p.created_at`);

  return {
    billId: b.id,
    kind: b.kind,
    number: b.number,
    splitPart: b.split_part,
    splitOf: b.split_of,
    orderNumber: b.order_number,
    type: b.type,
    label: orderLabel({ ...b, number: b.order_number }),
    outlet: {
      name: b.outlet_name,
      address: b.address || null,
      phone: b.phone || null,
      footer: b.footer || null,
    },
    register: b.register,
    cashier: b.cashier,
    paidAt: b.paid_at ? new Date(b.paid_at).toISOString() : null,
    lines: lines.map((l) => ({
      name: l.name,
      quantity: l.quantity.replace(/\.?0+$/, ""),
      unitPriceMinor: l.unit_price_minor,
      grossMinor: l.gross_minor,
      addons: l.addons,
    })),
    totals: {
      ...totalsView({
        subtotalMinor: BigInt(b.subtotal_minor),
        discountMinor: BigInt(b.discount_minor),
        // The bill keeps one discount total; the receipt prints one line for it.
        lineDiscountMinor: BigInt(b.discount_minor),
        billDiscountMinor: 0n,
        serviceChargeMinor: BigInt(b.service_charge_minor),
        exclusiveTaxMinor: BigInt(b.exclusive_tax_minor),
        deliveryChargeMinor: BigInt(b.delivery_charge_minor),
        roundingMinor: BigInt(b.rounding_minor),
        totalMinor: BigInt(b.total_minor),
        taxes: [],
      }),
      taxes: taxes.map((t) => ({
        id: t.tax_id,
        name: t.name,
        inclusive: t.inclusive,
        amountMinor: t.amount_minor,
      })),
    },
    payments: payments.map((p) => ({
      method: p.method,
      amountMinor: p.amount_minor,
      tenderedMinor: p.tendered_minor,
      changeMinor: p.change_minor,
      cardLast4: p.card_last4,
      reference: p.reference,
    })),
    changeMinor: payments.reduce((a, p) => a + BigInt(p.change_minor), 0n).toString(),
  };
}
