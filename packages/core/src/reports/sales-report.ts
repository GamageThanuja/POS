import { divRound, RoundingMode } from "../money/rounding";
import { checkClose, expectedCash, type CloseCheck, type DenominationCount } from "../cash/shift";
import type { MethodKind } from "../payment/tender";
import { sumMinor } from "../math/minor";

/**
 * Figures for the X report, the shift close report and the Z report
 * (FR-CSH-08, -09, -10, -11; layout P2). The same sections for all three:
 * sales, payments, cash drawer and voids. The Z adds the cash count, sales by
 * category and the day's shifts. Owner decision (2026-12-08): refunds are a
 * separate line; payments show collected − refunds per method.
 */

export interface ReportBill {
  subtotalMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  taxes: readonly { id: string; name: string; inclusive: boolean; amountMinor: bigint }[];
  deliveryChargeMinor: bigint;
  roundingMinor: bigint;
  totalMinor: bigint;
  /** Guests counted once per order (0 on the extra parts of a split bill). */
  guests: number;
  lines: readonly { category: string; qtyMilli: bigint; grossMinor: bigint }[];
}

export interface ReportPayment {
  methodCode: string;
  methodName: string;
  kind: MethodKind;
  /** Amount applied to the bill (cash: tendered − change). */
  amountMinor: bigint;
  tipMinor: bigint;
}

export interface ReportRefund {
  methodCode: string;
  methodName: string;
  kind: MethodKind;
  amountMinor: bigint;
}

export interface ReportMovement {
  kind: "drop" | "payout" | "pay_in";
  amountMinor: bigint;
  /** Payout expense category (W2). */
  category?: string;
}

export interface ReportVoid {
  qtyMilli: bigint;
  valueMinor: bigint;
}

export interface ReportInput {
  bills: readonly ReportBill[];
  payments: readonly ReportPayment[];
  refunds: readonly ReportRefund[];
  movements: readonly ReportMovement[];
  voids: readonly ReportVoid[];
  /** Opening float (Z: per counter, the float its first shift was expected to start with). */
  openingFloatMinor: bigint;
  /** Z: later floats brought from the safe the same day (owner decision 2026-12-08). */
  floatsFromSafeMinor?: bigint;
  /** Counted cash at close (null for an X report). */
  countedMinor: bigint | null;
  /** Difference allowed without approval (FR-CSH-07). */
  differenceLimitMinor: bigint;
}

export interface SalesReport {
  sales: {
    bills: number;
    guests: number;
    grossMinor: bigint;
    discountsMinor: bigint;
    netMinor: bigint;
    serviceChargeMinor: bigint;
    taxes: { name: string; inclusive: boolean; amountMinor: bigint }[];
    deliveryMinor: bigint;
    roundingMinor: bigint;
    totalSalesMinor: bigint;
    averageBillMinor: bigint;
    refunds: { count: number; amountMinor: bigint };
  };
  payments: {
    methods: { code: string; name: string; count: number; amountMinor: bigint }[];
    totalCollectedMinor: bigint;
    tips: { count: number; amountMinor: bigint };
  };
  drawer: {
    openingFloatMinor: bigint;
    floatsFromSafeMinor: bigint;
    cashSalesMinor: bigint;
    cashTipsMinor: bigint;
    payInsMinor: bigint;
    dropsMinor: bigint;
    payoutsMinor: bigint;
    payouts: { category: string; amountMinor: bigint }[];
    cashRefundsMinor: bigint;
    expectedMinor: bigint;
    close: CloseCheck | null;
  };
  voids: { qtyMilli: bigint; valueMinor: bigint };
}

function groupSum<T>(items: readonly T[], key: (t: T) => string, amount: (t: T) => bigint) {
  const map = new Map<string, { count: number; amountMinor: bigint; first: T }>();
  for (const item of items) {
    const k = key(item);
    const cur = map.get(k) ?? { count: 0, amountMinor: 0n, first: item };
    cur.count += 1;
    cur.amountMinor += amount(item);
    map.set(k, cur);
  }
  return map;
}

export function buildSalesReport(input: ReportInput): SalesReport {
  const { bills, payments, refunds, movements } = input;
  const total = sumMinor(bills.map((b) => b.totalMinor));

  const taxMap = new Map<string, { name: string; inclusive: boolean; amountMinor: bigint }>();
  for (const t of bills.flatMap((b) => b.taxes)) {
    const cur = taxMap.get(t.id) ?? { name: t.name, inclusive: t.inclusive, amountMinor: 0n };
    cur.amountMinor += t.amountMinor;
    taxMap.set(t.id, cur);
  }

  // Payments by method: collected minus refunds, in the order methods first appear.
  const methods = new Map<
    string,
    { code: string; name: string; count: number; amountMinor: bigint }
  >();
  for (const p of payments) {
    const m = methods.get(p.methodCode) ?? {
      code: p.methodCode,
      name: p.methodName,
      count: 0,
      amountMinor: 0n,
    };
    m.count += 1;
    m.amountMinor += p.amountMinor;
    methods.set(p.methodCode, m);
  }
  for (const r of refunds) {
    const m = methods.get(r.methodCode) ?? {
      code: r.methodCode,
      name: r.methodName,
      count: 0,
      amountMinor: 0n,
    };
    m.amountMinor -= r.amountMinor;
    methods.set(r.methodCode, m);
  }
  const tips = payments.filter((p) => p.tipMinor > 0n);

  const byKind = (kind: ReportMovement["kind"]) =>
    sumMinor(movements.filter((m) => m.kind === kind).map((m) => m.amountMinor));
  const payouts = [
    ...groupSum(
      movements.filter((m) => m.kind === "payout"),
      (m) => m.category ?? "Other",
      (m) => m.amountMinor,
    ),
  ].map(([category, v]) => ({ category, amountMinor: v.amountMinor }));

  const cashPayments = payments.filter((p) => p.kind === "cash");
  const drawerMovements = {
    openingFloatMinor: input.openingFloatMinor,
    floatsFromSafeMinor: input.floatsFromSafeMinor ?? 0n,
    cashSalesMinor: sumMinor(cashPayments.map((p) => p.amountMinor)),
    cashTipsMinor: sumMinor(cashPayments.map((p) => p.tipMinor)),
    payInsMinor: byKind("pay_in"),
    dropsMinor: byKind("drop"),
    payoutsMinor: byKind("payout"),
    cashRefundsMinor: sumMinor(refunds.filter((r) => r.kind === "cash").map((r) => r.amountMinor)),
  };
  const expected = expectedCash(drawerMovements);

  return {
    sales: {
      bills: bills.length,
      guests: bills.reduce((a, b) => a + b.guests, 0),
      grossMinor: sumMinor(bills.map((b) => b.subtotalMinor)),
      discountsMinor: sumMinor(bills.map((b) => b.discountMinor)),
      netMinor: sumMinor(bills.map((b) => b.netMinor)),
      serviceChargeMinor: sumMinor(bills.map((b) => b.serviceChargeMinor)),
      taxes: [...taxMap.values()],
      deliveryMinor: sumMinor(bills.map((b) => b.deliveryChargeMinor)),
      roundingMinor: sumMinor(bills.map((b) => b.roundingMinor)),
      totalSalesMinor: total,
      averageBillMinor: bills.length
        ? divRound(total, BigInt(bills.length), RoundingMode.HALF_UP)
        : 0n,
      refunds: { count: refunds.length, amountMinor: sumMinor(refunds.map((r) => r.amountMinor)) },
    },
    payments: {
      methods: [...methods.values()],
      totalCollectedMinor: sumMinor([...methods.values()].map((m) => m.amountMinor)),
      tips: { count: tips.length, amountMinor: sumMinor(tips.map((p) => p.tipMinor)) },
    },
    drawer: {
      ...drawerMovements,
      payouts,
      expectedMinor: expected,
      close:
        input.countedMinor === null
          ? null
          : checkClose(expected, input.countedMinor, input.differenceLimitMinor),
    },
    voids: {
      qtyMilli: sumMinor(input.voids.map((v) => v.qtyMilli)),
      valueMinor: sumMinor(input.voids.map((v) => v.valueMinor)),
    },
  };
}

export interface ZShift {
  number: string;
  cashierName: string;
  openedAt: Date;
  closedAt: Date;
  totalSalesMinor: bigint;
  differenceMinor: bigint;
}

export interface ZExtras {
  cashCount: { denominationMinor: bigint; count: number; amountMinor: bigint }[];
  looseCashMinor: bigint;
  categories: { name: string; qtyMilli: bigint; grossMinor: bigint }[];
  shifts: (ZShift & { status: "Balanced" | "Short" | "Over" })[];
}

/** Z-only sections: combined cash count, sales by category (gross, largest first) and shifts. */
export function buildZExtras(
  bills: readonly ReportBill[],
  counts: readonly DenominationCount[],
  looseCashMinor: bigint,
  shifts: readonly ZShift[],
): ZExtras {
  const denoms = new Map<bigint, number>();
  for (const c of counts)
    denoms.set(c.denominationMinor, (denoms.get(c.denominationMinor) ?? 0) + c.count);
  const cats = new Map<string, { qtyMilli: bigint; grossMinor: bigint }>();
  for (const l of bills.flatMap((b) => b.lines)) {
    const cur = cats.get(l.category) ?? { qtyMilli: 0n, grossMinor: 0n };
    cur.qtyMilli += l.qtyMilli;
    cur.grossMinor += l.grossMinor;
    cats.set(l.category, cur);
  }
  return {
    cashCount: [...denoms]
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => (a > b ? -1 : 1))
      .map(([d, count]) => ({ denominationMinor: d, count, amountMinor: d * BigInt(count) })),
    looseCashMinor,
    categories: [...cats]
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) =>
        a.grossMinor === b.grossMinor
          ? a.name.localeCompare(b.name)
          : a.grossMinor > b.grossMinor
            ? -1
            : 1,
      ),
    shifts: shifts.map((s) => ({
      ...s,
      status: s.differenceMinor === 0n ? "Balanced" : s.differenceMinor < 0n ? "Short" : "Over",
    })),
  };
}
