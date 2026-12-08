import { allocateMinor, sumMinor } from "../math/minor";
import type { LineTotals, TotalsResult } from "./totals";

/**
 * Bill splitting (FR-BIL-02, -03, -04). Every amount of the original bill is
 * divided exactly, so the parts always add up to the original to the cent:
 * per line, each component (gross, discounts, net, service charge, each tax)
 * is allocated across the line's shares by largest remainder; part totals are
 * the original rounded total allocated in rounding increments in proportion to
 * the parts' unrounded totals; the difference is that part's rounding.
 */

export interface LineShare {
  lineId: string;
  /** Index of the part (0-based). */
  part: number;
  /** Weight of this part in the line: a quantity in thousandths, or 1 per seat. */
  weight: bigint;
}

export interface SplitLine {
  lineId: string;
  weight: bigint;
  grossMinor: bigint;
  lineDiscountMinor: bigint;
  billDiscountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  taxMinor: Record<string, bigint>;
}

export interface SplitPart {
  index: number;
  lines: SplitLine[];
  subtotalMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  serviceChargeMinor: bigint;
  /** Per tax id, inclusive and exclusive. */
  taxMinor: Record<string, bigint>;
  exclusiveTaxMinor: bigint;
  deliveryChargeMinor: bigint;
  roundingMinor: bigint;
  totalMinor: bigint;
}

type Component = Exclude<keyof LineTotals, "id" | "taxMinor" | "netMinor">;
/** Net is not allocated on its own: it is gross − discounts per share, so every part keeps that identity. */
const COMPONENTS: Component[] = [
  "grossMinor",
  "lineDiscountMinor",
  "billDiscountMinor",
  "serviceChargeMinor",
];

function emptyPart(index: number): SplitPart {
  return {
    index,
    lines: [],
    subtotalMinor: 0n,
    discountMinor: 0n,
    netMinor: 0n,
    serviceChargeMinor: 0n,
    taxMinor: {},
    exclusiveTaxMinor: 0n,
    deliveryChargeMinor: 0n,
    roundingMinor: 0n,
    totalMinor: 0n,
  };
}

/**
 * Splits a computed bill into `partCount` parts. Every line must have at least
 * one share with a positive weight; parts may be empty.
 * `roundingIncrementMinor` must be the one the bill was computed with.
 */
export function splitBill(
  bill: TotalsResult,
  shares: readonly LineShare[],
  partCount: number,
  roundingIncrementMinor: bigint,
): SplitPart[] {
  if (!Number.isSafeInteger(partCount) || partCount < 1) {
    throw new RangeError("partCount must be a positive integer");
  }
  const exclusive = new Set(bill.taxes.filter((t) => !t.inclusive).map((t) => t.id));
  const byLine = new Map<string, LineShare[]>();
  for (const s of shares) {
    if (!bill.lines.some((l) => l.id === s.lineId))
      throw new RangeError(`Unknown line ${s.lineId}`);
    if (!Number.isSafeInteger(s.part) || s.part < 0 || s.part >= partCount) {
      throw new RangeError(`Part ${s.part} is out of range`);
    }
    if (s.weight <= 0n) throw new RangeError("Share weights must be positive");
    byLine.set(s.lineId, [...(byLine.get(s.lineId) ?? []), s]);
  }

  const parts = Array.from({ length: partCount }, (_, i) => emptyPart(i));
  for (const line of bill.lines) {
    const ls = byLine.get(line.id);
    if (!ls) throw new RangeError(`Line ${line.id} is not assigned to any part`);
    const weights = ls.map((s) => s.weight);
    const split: Record<Component, bigint[]> = Object.fromEntries(
      COMPONENTS.map((c) => [c, allocateMinor(line[c], weights)]),
    ) as Record<Component, bigint[]>;
    const taxSplit = Object.entries(line.taxMinor).map(
      ([id, amount]) => [id, allocateMinor(amount, weights)] as const,
    );
    ls.forEach((s, k) => {
      const part = parts[s.part]!;
      const taxMinor = Object.fromEntries(taxSplit.map(([id, a]) => [id, a[k]!]));
      part.lines.push({
        lineId: line.id,
        weight: s.weight,
        grossMinor: split.grossMinor[k]!,
        lineDiscountMinor: split.lineDiscountMinor[k]!,
        billDiscountMinor: split.billDiscountMinor[k]!,
        netMinor: split.grossMinor[k]! - split.lineDiscountMinor[k]! - split.billDiscountMinor[k]!,
        serviceChargeMinor: split.serviceChargeMinor[k]!,
        taxMinor,
      });
    });
  }

  // Delivery charge follows the parts' net value (evenly if all nets are zero).
  const delivery = allocateMinor(
    bill.deliveryChargeMinor,
    parts.map((p) => sumMinor(p.lines.map((l) => l.netMinor))),
  );
  const raws = parts.map((p, i) => {
    p.subtotalMinor = sumMinor(p.lines.map((l) => l.grossMinor));
    p.discountMinor = sumMinor(p.lines.map((l) => l.lineDiscountMinor + l.billDiscountMinor));
    p.netMinor = sumMinor(p.lines.map((l) => l.netMinor));
    p.serviceChargeMinor = sumMinor(p.lines.map((l) => l.serviceChargeMinor));
    for (const l of p.lines) {
      for (const [id, a] of Object.entries(l.taxMinor)) p.taxMinor[id] = (p.taxMinor[id] ?? 0n) + a;
    }
    p.exclusiveTaxMinor = sumMinor(
      Object.entries(p.taxMinor)
        .filter(([id]) => exclusive.has(id))
        .map(([, a]) => a),
    );
    p.deliveryChargeMinor = delivery[i]!;
    return p.netMinor + p.serviceChargeMinor + p.exclusiveTaxMinor + p.deliveryChargeMinor;
  });

  if (roundingIncrementMinor < 1n || bill.totalMinor % roundingIncrementMinor !== 0n) {
    throw new RangeError("The bill total is not a multiple of the rounding increment");
  }
  const units = allocateMinor(bill.totalMinor / roundingIncrementMinor, raws);
  parts.forEach((p, i) => {
    p.totalMinor = units[i]! * roundingIncrementMinor;
    p.roundingMinor = p.totalMinor - raws[i]!;
  });
  return parts;
}

/** Shares for a split by items: `assignments` give part quantities per line (W10). */
export function itemShares(
  lines: readonly { id: string; qtyMilli: bigint }[],
  assignments: readonly { lineId: string; part: number; qtyMilli: bigint }[],
): LineShare[] {
  for (const line of lines) {
    const assigned = sumMinor(
      assignments.filter((a) => a.lineId === line.id).map((a) => a.qtyMilli),
    );
    if (assigned !== line.qtyMilli) {
      throw new RangeError(`Line ${line.id}: ${assigned} of ${line.qtyMilli} assigned`);
    }
  }
  return assignments.map((a) => ({ lineId: a.lineId, part: a.part, weight: a.qtyMilli }));
}

/**
 * Shares for a split by seat (FR-BIL-04): seat-tagged lines go to their seat's
 * part; lines without a seat are shared evenly by every seat.
 * Returns the shares and the seat number of each part.
 */
export function seatShares(lines: readonly { id: string; seat: number | null }[]): {
  shares: LineShare[];
  seats: number[];
} {
  const seats = [...new Set(lines.map((l) => l.seat).filter((s): s is number => s !== null))].sort(
    (a, b) => a - b,
  );
  if (seats.length === 0) throw new RangeError("No line has a seat number");
  const shares = lines.flatMap((l) =>
    l.seat === null
      ? seats.map((_, part) => ({ lineId: l.id, part, weight: 1n }))
      : [{ lineId: l.id, part: seats.indexOf(l.seat), weight: 1n }],
  );
  return { shares, seats };
}

/**
 * Equal split (FR-BIL-03): N shares of the total in whole rounding increments;
 * the last share absorbs the remainder. Components follow the share amounts.
 */
export function splitEqually(
  bill: TotalsResult,
  n: number,
  roundingIncrementMinor: bigint,
): SplitPart[] {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("n must be a positive integer");
  const share = (bill.totalMinor / BigInt(n) / roundingIncrementMinor) * roundingIncrementMinor;
  const totals = Array.from({ length: n }, (_, i) =>
    i < n - 1 ? share : bill.totalMinor - share * BigInt(n - 1),
  );
  // Components follow the share amounts; a zero total spreads them evenly instead.
  const weights = bill.totalMinor === 0n ? totals.map(() => 1n) : totals;
  const shares: LineShare[] = bill.lines.flatMap((l) =>
    weights.flatMap((weight, part) => (weight > 0n ? [{ lineId: l.id, part, weight }] : [])),
  );
  const parts = splitBill(bill, shares, n, 1n);
  parts.forEach((p, i) => {
    const raw = p.totalMinor - p.roundingMinor;
    p.totalMinor = totals[i]!;
    p.roundingMinor = p.totalMinor - raw;
  });
  return parts;
}
