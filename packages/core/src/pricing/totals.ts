import type { Ratio } from "../money/decimal";
import { divRound, RoundingMode } from "../money/rounding";
import {
  addRatio,
  allocateMinor,
  minMinor,
  mulRatio,
  percentOf,
  percentToRatio,
  ratio,
  roundRatio,
  sumMinor,
} from "../math/minor";

/**
 * Bill totals engine (URS §9, CLAUDE.md rule 11). Order of operations:
 *   1. subtotal of items and add-ons (gross)
 *   2. less discounts: line discounts, then the bill discount (FR-PRM-03, -10)
 *   3. plus service charge on the net, for the order types it applies to
 *   4. plus taxes, per tax: base = net + service-charge share of the lines in the
 *      tax's groups; exclusive taxes are added, inclusive taxes are extracted
 *   5. plus delivery charge (not discounted, not taxed)
 *   6. rounding of the total to an increment (Rs. 1 = 100 minor), half up
 * Each bill-level amount is rounded once, half up, then allocated to lines by
 * largest remainder so line shares always sum exactly (splits, refunds, reports).
 */

export type OrderType = "dine_in" | "takeaway" | "delivery";

export type Discount =
  { kind: "percent"; percent: string } | { kind: "amount"; amountMinor: bigint };

export interface TotalsLineInput {
  id: string;
  /** Quantity in thousandths (1 = 1000n). */
  qtyMilli: bigint;
  /** Unit price including add-ons and combo extras, in minor units. */
  unitPriceMinor: bigint;
  taxGroupId: string;
  discount?: Discount | null;
}

export interface TaxRule {
  id: string;
  name: string;
  ratePercent: string;
  inclusive: boolean;
  taxGroupIds: readonly string[];
}

export interface TotalsConfig {
  serviceCharge: { ratePercent: string; orderTypes: readonly OrderType[] } | null;
  /** Taxes effective at the bill time (the caller filters by effective dates). */
  taxes: readonly TaxRule[];
  /** Rounding increment for the total in minor units (100 = Rs. 1). 1 = no rounding. */
  roundingIncrementMinor: bigint;
}

export interface TotalsInput {
  orderType: OrderType;
  lines: readonly TotalsLineInput[];
  billDiscount?: Discount | null;
  deliveryChargeMinor?: bigint;
  config: TotalsConfig;
}

export interface LineTotals {
  id: string;
  grossMinor: bigint;
  lineDiscountMinor: bigint;
  billDiscountMinor: bigint;
  /** gross − line discount − bill discount share. */
  netMinor: bigint;
  serviceChargeMinor: bigint;
  /** This line's share of each tax (inclusive and exclusive), by tax id. */
  taxMinor: Record<string, bigint>;
}

export interface TaxTotal {
  id: string;
  name: string;
  ratePercent: string;
  inclusive: boolean;
  baseMinor: bigint;
  amountMinor: bigint;
}

export interface TotalsResult {
  lines: LineTotals[];
  subtotalMinor: bigint;
  lineDiscountMinor: bigint;
  billDiscountMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  taxes: TaxTotal[];
  exclusiveTaxMinor: bigint;
  inclusiveTaxMinor: bigint;
  deliveryChargeMinor: bigint;
  roundingMinor: bigint;
  totalMinor: bigint;
}

function validatePercent(percent: string, what: string): Ratio {
  const r = percentToRatio(percent);
  if (r.num < 0n || r.num > r.den) throw new RangeError(`${what} must be between 0 and 100%`);
  return r;
}

function discountAmount(baseMinor: bigint, d: Discount | null | undefined, what: string): bigint {
  if (!d) return 0n;
  if (d.kind === "percent") {
    validatePercent(d.percent, what);
    return percentOf(baseMinor, d.percent);
  }
  if (d.amountMinor < 0n) throw new RangeError(`${what} cannot be negative`);
  // Never push below zero (FR-PRM-10).
  return minMinor(d.amountMinor, baseMinor);
}

export function computeTotals(input: TotalsInput): TotalsResult {
  const { config } = input;
  if (config.roundingIncrementMinor < 1n) throw new RangeError("Rounding increment must be ≥ 1");
  const delivery = input.deliveryChargeMinor ?? 0n;
  if (delivery < 0n) throw new RangeError("Delivery charge cannot be negative");

  // 1–2. Gross and line discounts.
  const lines = input.lines.map((l) => {
    if (l.qtyMilli <= 0n) throw new RangeError(`Line ${l.id}: quantity must be positive`);
    if (l.unitPriceMinor < 0n) throw new RangeError(`Line ${l.id}: price cannot be negative`);
    const gross = divRound(l.unitPriceMinor * l.qtyMilli, 1000n, RoundingMode.HALF_UP);
    const lineDiscount = discountAmount(gross, l.discount, "Line discount");
    return { input: l, gross, lineDiscount, afterLine: gross - lineDiscount };
  });
  const subtotal = sumMinor(lines.map((l) => l.gross));
  const lineDiscountTotal = sumMinor(lines.map((l) => l.lineDiscount));
  const afterLineTotal = subtotal - lineDiscountTotal;

  // 2. Bill discount, allocated to lines by their net.
  const billDiscount = discountAmount(afterLineTotal, input.billDiscount, "Bill discount");
  const billShares =
    lines.length > 0
      ? allocateMinor(
          billDiscount,
          lines.map((l) => l.afterLine),
        )
      : [];
  const nets = lines.map((l, i) => l.afterLine - billShares[i]!);
  const net = afterLineTotal - billDiscount;

  // 3. Service charge.
  const sc = config.serviceCharge;
  const serviceCharge =
    sc && sc.orderTypes.includes(input.orderType)
      ? percentOf(net, (validatePercent(sc.ratePercent, "Service charge"), sc.ratePercent))
      : 0n;
  const scShares = lines.length > 0 ? allocateMinor(serviceCharge, nets) : [];
  const bases = nets.map((n, i) => n + scShares[i]!);

  // 4. Taxes. Inclusive taxes on a line are extracted together: tax_t = base × r_t / (1 + Σr).
  const applies = (tax: TaxRule, i: number) => tax.taxGroupIds.includes(lines[i]!.input.taxGroupId);
  const rates = config.taxes.map((t) => validatePercent(t.ratePercent, `Tax ${t.name}`));
  const inclusiveSum = lines.map((_, i) =>
    config.taxes.reduce(
      (acc, t, ti) => (t.inclusive && applies(t, i) ? addRatio(acc, rates[ti]!) : acc),
      ratio(0n),
    ),
  );
  const lineTax: Record<string, bigint>[] = lines.map(() => ({}));
  const taxes: TaxTotal[] = config.taxes.map((tax, ti) => {
    const rate = rates[ti]!;
    const weights = lines.map((_, i) => {
      if (!applies(tax, i)) return ratio(0n);
      const base = ratio(bases[i]!);
      return tax.inclusive
        ? mulRatio(
            base,
            ratio(
              rate.num * inclusiveSum[i]!.den,
              rate.den * (inclusiveSum[i]!.den + inclusiveSum[i]!.num),
            ),
          )
        : mulRatio(base, rate);
    });
    const exact = weights.reduce(addRatio, ratio(0n));
    const amount = roundRatio(exact, RoundingMode.HALF_UP);
    const shares = lines.length > 0 ? allocateMinor(amount, weights) : [];
    shares.forEach((s, i) => {
      if (applies(tax, i)) lineTax[i]![tax.id] = s;
    });
    return {
      id: tax.id,
      name: tax.name,
      ratePercent: tax.ratePercent,
      inclusive: tax.inclusive,
      baseMinor: sumMinor(bases.filter((_, i) => applies(tax, i))),
      amountMinor: amount,
    };
  });
  const exclusiveTax = sumMinor(taxes.filter((t) => !t.inclusive).map((t) => t.amountMinor));
  const inclusiveTax = sumMinor(taxes.filter((t) => t.inclusive).map((t) => t.amountMinor));

  // 5–6. Delivery and rounding.
  const raw = net + serviceCharge + exclusiveTax + delivery;
  const total =
    divRound(raw, config.roundingIncrementMinor, RoundingMode.HALF_UP) *
    config.roundingIncrementMinor;

  return {
    lines: lines.map((l, i) => ({
      id: l.input.id,
      grossMinor: l.gross,
      lineDiscountMinor: l.lineDiscount,
      billDiscountMinor: billShares[i]!,
      netMinor: nets[i]!,
      serviceChargeMinor: scShares[i]!,
      taxMinor: lineTax[i]!,
    })),
    subtotalMinor: subtotal,
    lineDiscountMinor: lineDiscountTotal,
    billDiscountMinor: billDiscount,
    discountMinor: lineDiscountTotal + billDiscount,
    netMinor: net,
    serviceChargeMinor: serviceCharge,
    taxes,
    exclusiveTaxMinor: exclusiveTax,
    inclusiveTaxMinor: inclusiveTax,
    deliveryChargeMinor: delivery,
    roundingMinor: total - raw,
    totalMinor: total,
  };
}
