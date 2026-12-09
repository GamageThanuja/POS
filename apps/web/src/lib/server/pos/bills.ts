import "server-only";
import { allocateMinor } from "@pos/core/math";
import { milliToQuantity, quantityToMilli } from "@pos/core/order";
import {
  itemShares,
  splitBill,
  splitEqually,
  type SplitPart,
  type TotalsResult,
} from "@pos/core/pricing";
import type { SplitInput, SplitPartView } from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { writeAudit } from "../audit";
import { authorize } from "../auth/permissions";
import { auditActor, type SessionCtx } from "../auth/session";
import { badRequest, conflict } from "../http";
import { loadTotalsConfig } from "./config";
import { lockOrder, orderLines, orderTotals, type LockedOrder, type LineRow } from "./orders";

/**
 * Bills before payment (URS §11): the pre-bill (FR-BIL-01) and split bills
 * (FR-BIL-02, -03). An unpaid bill is a `pre_bill` row without a number; paying
 * it turns it into the `final` bill with the register's next number, so a
 * cancelled split never uses up a bill number (FR-BIL-13). Every amount comes
 * from @pos/core: the parts of a split always add up to the order to the cent.
 */

export interface BillLineAmounts {
  line: LineRow;
  qtyMilli: bigint;
  grossMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  exclusiveTaxMinor: bigint;
  inclusiveTaxMinor: bigint;
  /** Every tax by id, kept on the bill line for returns (RET1). */
  taxDetail: Record<string, bigint>;
}

export interface BillAmounts {
  subtotalMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  exclusiveTaxMinor: bigint;
  inclusiveTaxMinor: bigint;
  deliveryChargeMinor: bigint;
  roundingMinor: bigint;
  totalMinor: bigint;
  lines: BillLineAmounts[];
  taxes: {
    id: string;
    name: string;
    ratePercent: string;
    inclusive: boolean;
    baseMinor: bigint;
    amountMinor: bigint;
  }[];
}

function splitTax(taxMinor: Record<string, bigint>, inclusive: Set<string>) {
  const entries = Object.entries(taxMinor);
  return {
    exclusiveTaxMinor: entries.filter(([id]) => !inclusive.has(id)).reduce((a, [, v]) => a + v, 0n),
    inclusiveTaxMinor: entries.filter(([id]) => inclusive.has(id)).reduce((a, [, v]) => a + v, 0n),
  };
}

/** The whole order as one bill. */
export function amountsFromTotals(totals: TotalsResult, lines: readonly LineRow[]): BillAmounts {
  const inclusive = new Set(totals.taxes.filter((t) => t.inclusive).map((t) => t.id));
  const byId = new Map(lines.map((l) => [l.id, l]));
  return {
    subtotalMinor: totals.subtotalMinor,
    discountMinor: totals.discountMinor,
    netMinor: totals.netMinor,
    serviceChargeMinor: totals.serviceChargeMinor,
    exclusiveTaxMinor: totals.exclusiveTaxMinor,
    inclusiveTaxMinor: totals.inclusiveTaxMinor,
    deliveryChargeMinor: totals.deliveryChargeMinor,
    roundingMinor: totals.roundingMinor,
    totalMinor: totals.totalMinor,
    lines: totals.lines.map((t) => {
      const line = byId.get(t.id)!;
      return {
        line,
        qtyMilli: quantityToMilli(line.quantity),
        grossMinor: t.grossMinor,
        discountMinor: t.lineDiscountMinor + t.billDiscountMinor,
        netMinor: t.netMinor,
        serviceChargeMinor: t.serviceChargeMinor,
        ...splitTax(t.taxMinor, inclusive),
        taxDetail: t.taxMinor,
      };
    }),
    taxes: totals.taxes.filter((x) => x.baseMinor > 0n).map((x) => ({ ...x })),
  };
}

/** One part of a split; `qtyOf` gives the part's quantity of a line. */
function amountsFromPart(
  totals: TotalsResult,
  part: SplitPart,
  lines: readonly LineRow[],
  qtyOf: (lineId: string, weight: bigint) => bigint,
  taxBases: Map<string, bigint>,
): BillAmounts {
  const inclusive = new Set(totals.taxes.filter((t) => t.inclusive).map((t) => t.id));
  const byId = new Map(lines.map((l) => [l.id, l]));
  return {
    subtotalMinor: part.subtotalMinor,
    discountMinor: part.discountMinor,
    netMinor: part.netMinor,
    serviceChargeMinor: part.serviceChargeMinor,
    exclusiveTaxMinor: part.exclusiveTaxMinor,
    inclusiveTaxMinor: Object.entries(part.taxMinor)
      .filter(([id]) => inclusive.has(id))
      .reduce((a, [, v]) => a + v, 0n),
    deliveryChargeMinor: part.deliveryChargeMinor,
    roundingMinor: part.roundingMinor,
    totalMinor: part.totalMinor,
    lines: part.lines.map((l) => ({
      line: byId.get(l.lineId)!,
      qtyMilli: qtyOf(l.lineId, l.weight),
      grossMinor: l.grossMinor,
      discountMinor: l.lineDiscountMinor + l.billDiscountMinor,
      netMinor: l.netMinor,
      serviceChargeMinor: l.serviceChargeMinor,
      ...splitTax(l.taxMinor, inclusive),
      taxDetail: l.taxMinor,
    })),
    taxes: totals.taxes
      .filter((x) => x.baseMinor > 0n)
      .map((x) => ({
        ...x,
        baseMinor: taxBases.get(x.id) ?? 0n,
        amountMinor: part.taxMinor[x.id] ?? 0n,
      })),
  };
}

/** Writes a bill with its lines and taxes. */
export async function insertBill(
  tx: Transaction,
  s: SessionCtx,
  o: Pick<LockedOrder, "id" | "business_day_id" | "guests">,
  a: BillAmounts,
  opts: {
    kind: "pre_bill" | "final";
    status: "open" | "paid";
    number: string | null;
    registerId: string | null;
    clientId: string | null;
    splitPart: number | null;
  },
): Promise<string> {
  const [bill] = await tx.execute<{ id: string }>(sql`
    insert into bills (tenant_id, outlet_id, order_id, business_day_id, register_id, kind, number, status,
                       split_part, guests, subtotal_minor, discount_minor, net_minor, service_charge_minor,
                       exclusive_tax_minor, inclusive_tax_minor, delivery_charge_minor, rounding_minor,
                       total_minor, issued_by, paid_at, client_id, created_by, updated_by)
    values (app_tenant_id(), ${s.outletId}, ${o.id}, ${o.business_day_id}, ${opts.registerId}, ${opts.kind},
            ${opts.number}, ${opts.status}, ${opts.splitPart}, ${o.guests ?? 0}, ${a.subtotalMinor},
            ${a.discountMinor}, ${a.netMinor}, ${a.serviceChargeMinor}, ${a.exclusiveTaxMinor},
            ${a.inclusiveTaxMinor}, ${a.deliveryChargeMinor}, ${a.roundingMinor}, ${a.totalMinor}, ${s.user.id},
            ${opts.status === "paid" ? sql`now()` : null}, ${opts.clientId}, ${s.user.id}, ${s.user.id})
    returning id`);
  const billId = bill!.id;
  for (const l of a.lines) {
    await tx.execute(sql`
      insert into bill_lines (tenant_id, bill_id, order_line_id, name, quantity, unit_price_minor, gross_minor,
                              discount_minor, net_minor, service_charge_minor, tax_minor, inclusive_tax_minor,
                              tax_detail, report_group, created_by, updated_by)
      values (app_tenant_id(), ${billId}, ${l.line.id}, ${l.line.name}, ${milliToQuantity(l.qtyMilli)},
              ${l.line.unit_price_minor}, ${l.grossMinor}, ${l.discountMinor}, ${l.netMinor},
              ${l.serviceChargeMinor}, ${l.exclusiveTaxMinor}, ${l.inclusiveTaxMinor},
              ${JSON.stringify(Object.fromEntries(Object.entries(l.taxDetail).map(([id, v]) => [id, v.toString()])))}::jsonb,
              ${l.line.report_group},
              ${s.user.id}, ${s.user.id})`);
  }
  for (const t of a.taxes) {
    await tx.execute(sql`
      insert into bill_taxes (tenant_id, bill_id, tax_id, name, rate_percent, inclusive, base_minor, amount_minor,
                              created_by, updated_by)
      values (app_tenant_id(), ${billId}, ${t.id}, ${t.name}, ${t.ratePercent}, ${t.inclusive}, ${t.baseMinor},
              ${t.amountMinor}, ${s.user.id}, ${s.user.id})`);
  }
  return billId;
}

/** Open (unpaid) parts of a split. */
export async function openSplitParts(tx: Transaction, orderId: string) {
  return tx.execute<{ id: string; total_minor: string; split_part: number }>(sql`
    select id, total_minor::text, split_part from bills
    where order_id = ${orderId} and kind = 'pre_bill' and status = 'open' and split_part is not null
    order by split_part`);
}

/** FR-BIL-01: a pre-bill of the whole order; the table shows "Bill printed". */
export async function printPreBill(
  tx: Transaction,
  s: SessionCtx,
  req: Request,
  orderId: string,
  version: number,
): Promise<string> {
  const o = await lockOrder(tx, s, orderId, version);
  const lines = await orderLines(tx, o.id);
  if (!lines.some((l) => l.status !== "voided"))
    throw conflict("There is nothing on this order yet.");
  const [before] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from bills where order_id = ${o.id} and kind = 'pre_bill' and split_part is null`);
  const reprint = (before?.n ?? 0) > 0;
  const { approverId } = await authorize(tx, s, req, {
    permission: reprint ? "bill.prebill_reprint" : "bill.prebill",
    subjectType: "order",
    subjectId: o.id,
    context: {},
    payload: { orderId: o.id, version },
  });
  await tx.execute(sql`
    update bills set status = 'replaced', updated_by = ${s.user.id}
    where order_id = ${o.id} and kind = 'pre_bill' and split_part is null and status = 'open'`);
  const totals = await orderTotals(tx, s.outletId, o, lines);
  const billId = await insertBill(tx, s, o, amountsFromTotals(totals, lines), {
    kind: "pre_bill",
    status: "open",
    number: null,
    registerId: s.device.registerId,
    clientId: null,
    splitPart: null,
  });
  await tx.execute(sql`
    update orders set status = 'bill_printed', version = version + 1, updated_by = ${s.user.id}
    where id = ${o.id}`);
  if (o.table_id)
    await tx.execute(sql`
      update dining_tables set status = 'bill_printed', version = version + 1, updated_by = ${s.user.id}
      where current_order_id = ${o.id}`);
  await writeAudit(tx, auditActor(s), {
    action: reprint ? "bill.prebill_reprinted" : "bill.prebill_printed",
    entityType: "bill",
    entityId: billId,
    approverId,
    after: { orderId: o.id, totalMinor: totals.totalMinor },
  });
  return billId;
}

/** FR-BIL-02, -03: splits the order into parts, each an unpaid bill. */
export async function splitOrder(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  input: SplitInput,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, input.version);
  const lines = (await orderLines(tx, o.id)).filter((l) => l.status !== "voided");
  if (lines.length === 0) throw conflict("There is nothing on this order yet.");
  const totals = await orderTotals(tx, s.outletId, o, lines);
  const { roundingIncrementMinor } = await loadTotalsConfig(tx, s.outletId);

  let parts: SplitPart[];
  let qtyOf: (lineId: string, part: number, weight: bigint) => bigint;
  if (input.mode === "items") {
    const known = new Set(lines.map((l) => l.id));
    // A combo's parts go with the combo.
    const children = new Map<string, string[]>();
    for (const l of lines)
      if (l.parent_line_id)
        children.set(l.parent_line_id, [...(children.get(l.parent_line_id) ?? []), l.id]);
    const assignments = input.assignments.flatMap((a) => {
      if (!known.has(a.lineId))
        throw badRequest("A line of the split is not on the order. Reload.");
      const qtyMilli = quantityToMilli(a.quantity);
      return [a.lineId, ...(children.get(a.lineId) ?? [])].map((lineId) => ({
        lineId,
        part: a.part,
        qtyMilli,
      }));
    });
    if (assignments.some((a) => a.part >= input.parts))
      throw badRequest("A line is in a part that doesn't exist");
    let shares;
    try {
      shares = itemShares(
        lines.map((l) => ({ id: l.id, qtyMilli: quantityToMilli(l.quantity) })),
        assignments,
      );
    } catch {
      throw badRequest("Every item must be in a part, in full");
    }
    parts = splitBill(totals, shares, input.parts, roundingIncrementMinor);
    if (parts.some((p) => p.lines.length === 0))
      throw badRequest("Every part needs at least one item");
    qtyOf = (_lineId, _part, weight) => weight;
  } else {
    parts = splitEqually(totals, input.parts, roundingIncrementMinor);
    const sums = new Map<string, bigint>();
    for (const p of parts)
      for (const l of p.lines) sums.set(l.lineId, (sums.get(l.lineId) ?? 0n) + l.weight);
    const qty = new Map(lines.map((l) => [l.id, quantityToMilli(l.quantity)]));
    qtyOf = (lineId, _part, weight) => {
      const share = (qty.get(lineId)! * weight) / (sums.get(lineId) ?? 1n);
      return share > 0n ? share : 1n;
    };
  }

  // Each tax base is shared out like its tax amount, so the parts add up exactly.
  const bases = new Map<string, bigint[]>();
  for (const t of totals.taxes.filter((x) => x.baseMinor > 0n)) {
    const weights = parts.map((p) => p.taxMinor[t.id] ?? 0n);
    bases.set(
      t.id,
      allocateMinor(t.baseMinor, weights.some((w) => w > 0n) ? weights : parts.map(() => 1n)),
    );
  }

  for (const p of parts) {
    const taxBases = new Map([...bases].map(([id, b]) => [id, b[p.index]!]));
    await insertBill(
      tx,
      s,
      o,
      amountsFromPart(totals, p, lines, (lineId, w) => qtyOf(lineId, p.index, w), taxBases),
      {
        kind: "pre_bill",
        status: "open",
        number: null,
        registerId: s.device.registerId,
        clientId: null,
        splitPart: p.index + 1,
      },
    );
  }
  await tx.execute(sql`
    update orders set version = version + 1, updated_by = ${s.user.id} where id = ${o.id}`);
  await writeAudit(tx, auditActor(s), {
    action: "bill.split",
    entityType: "order",
    entityId: o.id,
    after: { mode: input.mode, parts: parts.map((p) => p.totalMinor) },
  });
}

/** Undo a split while no part is paid. */
export async function unsplitOrder(
  tx: Transaction,
  s: SessionCtx,
  orderId: string,
  version: number,
): Promise<void> {
  const o = await lockOrder(tx, s, orderId, version, { split: true });
  const [paid] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from bills
    where order_id = ${o.id} and split_part is not null and status = 'paid'`);
  if ((paid?.n ?? 0) > 0) throw conflict("Part of this bill is already paid; pay the other parts.");
  const voided = await tx.execute(sql`
    update bills set status = 'voided', updated_by = ${s.user.id}
    where order_id = ${o.id} and kind = 'pre_bill' and split_part is not null and status = 'open'
    returning id`);
  if (voided.length === 0) throw conflict("This bill isn't split.");
  await tx.execute(sql`
    update orders set version = version + 1, updated_by = ${s.user.id} where id = ${o.id}`);
  await writeAudit(tx, auditActor(s), {
    action: "bill.unsplit",
    entityType: "order",
    entityId: o.id,
    after: { parts: voided.length },
  });
}

/** The current split, for the order screen. */
export async function splitView(tx: Transaction, orderId: string): Promise<SplitPartView[]> {
  const rows = await tx.execute<{
    id: string;
    split_part: number;
    total_minor: string;
    status: "open" | "paid";
    number: string | null;
    lines: { name: string; quantity: string; grossMinor: string }[];
  }>(sql`
    select b.id, b.split_part, b.total_minor::text, b.status, b.number,
           coalesce((select json_agg(json_build_object('name', bl.name, 'quantity', bl.quantity::text,
                                                       'grossMinor', bl.gross_minor::text) order by ol.sort)
                     from bill_lines bl join order_lines ol on ol.id = bl.order_line_id
                     where bl.bill_id = b.id and ol.parent_line_id is null), '[]') as lines
    from bills b
    where b.order_id = ${orderId} and b.split_part is not null and b.status in ('open', 'paid')
    order by b.split_part`);
  return rows.map((r) => ({
    billId: r.id,
    part: r.split_part,
    totalMinor: r.total_minor,
    status: r.status,
    number: r.number,
    lines: r.lines.map((l) => ({ ...l, quantity: l.quantity.replace(/\.?0+$/, "") })),
  }));
}
