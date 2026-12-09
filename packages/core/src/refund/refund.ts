import { divRound, RoundingMode } from "../money/rounding";
import { err, ok, type Result } from "../result";

/**
 * Returns of a paid bill (URS §11: "Refund (full or chosen lines)", manager
 * PIN, money back by the chosen method). Owner decision 2026-12-08: a refund
 * reverses income, service charge, tax and rounding by share.
 *
 * Shares are cumulative, so returns made in several goes add up to the bill to
 * the cent: returning quantity q of a line already returned up to p gives
 * share(p + q) − share(p), where share(n) = amount × n / quantity, half up.
 * A combo's parts follow it in proportion. The bill's rounding follows the
 * value returned; the delivery charge goes back with the last return
 * (decision 2026-12-09, see docs/plans/RET1.md).
 */

export interface RefundableLine {
  id: string;
  /** Set for a combo's parts: they are returned with their combo, never alone. */
  parentId: string | null;
  /** Quantity on the bill, in thousandths. */
  qtyMilli: bigint;
  /** Already returned (top-level lines; a combo's parts follow their combo). */
  refundedQtyMilli: bigint;
  /** After discounts; includes any inclusive tax. */
  netMinor: bigint;
  serviceChargeMinor: bigint;
  /** This line's share of every tax (inclusive and exclusive), by tax id. */
  taxMinor: Readonly<Record<string, bigint>>;
  reportGroup: string;
}

export interface RefundableBill {
  lines: readonly RefundableLine[];
  inclusiveTaxIds: readonly string[];
  deliveryChargeMinor: bigint;
  roundingMinor: bigint;
}

export interface RefundRequestLine {
  lineId: string;
  qtyMilli: bigint;
}

export interface RefundLineShare {
  lineId: string;
  qtyMilli: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  taxMinor: Record<string, bigint>;
  roundingMinor: bigint;
  /** net + service charge + exclusive taxes + rounding. */
  amountMinor: bigint;
  reportGroup: string;
}

export interface RefundBreakdown {
  lines: RefundLineShare[];
  netMinor: bigint;
  serviceChargeMinor: bigint;
  exclusiveTaxMinor: bigint;
  deliveryMinor: bigint;
  roundingMinor: bigint;
  /** The money given back. */
  amountMinor: bigint;
  /** Every tax reversed, by tax id. */
  taxes: { taxId: string; amountMinor: bigint }[];
  /** Income reversed per report group: net less the inclusive tax inside it. */
  incomeByGroup: { group: string; amountMinor: bigint }[];
  /** After this return nothing is left on the bill. */
  complete: boolean;
}

export type RefundError =
  | { code: "EMPTY" }
  | { code: "ZERO" }
  | { code: "UNKNOWN_LINE"; lineId: string }
  | { code: "NOT_TOP_LEVEL"; lineId: string }
  | { code: "DUPLICATE_LINE"; lineId: string }
  | { code: "BAD_QUANTITY"; lineId: string }
  | { code: "TOO_MUCH"; lineId: string; leftMilli: bigint };

const shareAt = (amount: bigint, n: bigint, of: bigint): bigint =>
  divRound(amount * n, of, RoundingMode.HALF_UP);

export function computeRefund(
  bill: RefundableBill,
  request: readonly RefundRequestLine[],
): Result<RefundBreakdown, RefundError> {
  if (request.length === 0) return err({ code: "EMPTY" });
  const byId = new Map(bill.lines.map((l) => [l.id, l]));
  const top = bill.lines.filter((l) => l.parentId === null);
  const inclusive = new Set(bill.inclusiveTaxIds);

  // Returned quantity of each top-level line before and after this return.
  const after = new Map(top.map((l) => [l.id, l.refundedQtyMilli]));
  for (const r of request) {
    const l = byId.get(r.lineId);
    if (!l) return err({ code: "UNKNOWN_LINE", lineId: r.lineId });
    if (l.parentId !== null) return err({ code: "NOT_TOP_LEVEL", lineId: r.lineId });
    if (r.qtyMilli <= 0n) return err({ code: "BAD_QUANTITY", lineId: r.lineId });
    if (after.get(l.id) !== l.refundedQtyMilli)
      return err({ code: "DUPLICATE_LINE", lineId: r.lineId });
    const left = l.qtyMilli - l.refundedQtyMilli;
    if (r.qtyMilli > left) return err({ code: "TOO_MUCH", lineId: r.lineId, leftMilli: left });
    after.set(l.id, l.refundedQtyMilli + r.qtyMilli);
  }

  /** Returned quantity of any line, before (`prev`) or after this return. */
  const returned = (l: RefundableLine, prev: boolean): bigint => {
    const parent = l.parentId === null ? l : byId.get(l.parentId)!;
    const n = prev ? parent.refundedQtyMilli : after.get(parent.id)!;
    return l === parent ? n : (l.qtyMilli * n) / parent.qtyMilli;
  };
  const exclusiveTax = (taxMinor: Readonly<Record<string, bigint>>) =>
    Object.entries(taxMinor).reduce((a, [id, v]) => (inclusive.has(id) ? a : a + v), 0n);
  const value = (l: RefundableLine, n: bigint) =>
    shareAt(l.netMinor + l.serviceChargeMinor + exclusiveTax(l.taxMinor), n, l.qtyMilli);

  const lines: RefundLineShare[] = [];
  let billValue = 0n;
  let valueBefore = 0n;
  let valueAfter = 0n;
  for (const l of bill.lines) {
    const p = returned(l, true);
    const n = returned(l, false);
    billValue += value(l, l.qtyMilli);
    valueBefore += value(l, p);
    valueAfter += value(l, n);
    if (n === p) continue;
    const part = (amount: bigint) =>
      shareAt(amount, n, l.qtyMilli) - shareAt(amount, p, l.qtyMilli);
    const taxMinor = Object.fromEntries(Object.entries(l.taxMinor).map(([id, v]) => [id, part(v)]));
    const net = part(l.netMinor);
    const sc = part(l.serviceChargeMinor);
    lines.push({
      lineId: l.id,
      qtyMilli: n - p,
      netMinor: net,
      serviceChargeMinor: sc,
      taxMinor,
      roundingMinor: 0n,
      amountMinor: net + sc + exclusiveTax(taxMinor),
      reportGroup: l.reportGroup,
    });
  }

  const rounding =
    billValue === 0n
      ? 0n
      : divRound(bill.roundingMinor * valueAfter, billValue, RoundingMode.HALF_UP) -
        divRound(bill.roundingMinor * valueBefore, billValue, RoundingMode.HALF_UP);
  // The bill-level rounding share rides on the first line returned.
  lines[0]!.roundingMinor = rounding;
  lines[0]!.amountMinor += rounding;

  const complete = top.every((l) => after.get(l.id) === l.qtyMilli);
  const deliveryMinor = complete ? bill.deliveryChargeMinor : 0n;
  const sum = (f: (l: RefundLineShare) => bigint) => lines.reduce((a, l) => a + f(l), 0n);

  const taxes = new Map<string, bigint>();
  const income = new Map<string, bigint>();
  for (const l of lines) {
    let inside = 0n;
    for (const [id, v] of Object.entries(l.taxMinor)) {
      taxes.set(id, (taxes.get(id) ?? 0n) + v);
      if (inclusive.has(id)) inside += v;
    }
    income.set(l.reportGroup, (income.get(l.reportGroup) ?? 0n) + l.netMinor - inside);
  }

  const amountMinor = sum((l) => l.amountMinor) + deliveryMinor;
  if (amountMinor <= 0n) return err({ code: "ZERO" });
  return ok({
    lines,
    netMinor: sum((l) => l.netMinor),
    serviceChargeMinor: sum((l) => l.serviceChargeMinor),
    exclusiveTaxMinor: sum((l) => exclusiveTax(l.taxMinor)),
    deliveryMinor,
    roundingMinor: rounding,
    amountMinor,
    taxes: [...taxes].map(([taxId, a]) => ({ taxId, amountMinor: a })),
    incomeByGroup: [...income].map(([group, a]) => ({ group, amountMinor: a })),
    complete,
  });
}
