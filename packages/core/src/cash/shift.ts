import { maxMinor, minMinor, sumMinor } from "../math/minor";

/** Cash and shift control (URS §12, FR-CSH-01..-13, W2, W12). */

/** Sri Lankan notes and coins in minor units (Rs. 5,000 down to Rs. 1). */
export const LKR_DENOMINATIONS_MINOR: readonly bigint[] = [
  500_000n,
  200_000n,
  100_000n,
  50_000n,
  10_000n,
  5_000n,
  2_000n,
  1_000n,
  500n,
  200n,
  100n,
];

export interface DenominationCount {
  denominationMinor: bigint;
  count: number;
}

/** Total of a count by denomination plus loose coins entered as one amount (W2 "Coins"). */
export function countTotal(counts: readonly DenominationCount[], looseMinor = 0n): bigint {
  for (const c of counts) {
    if (!Number.isSafeInteger(c.count) || c.count < 0)
      throw new RangeError("Counts must be whole numbers ≥ 0");
    if (c.denominationMinor <= 0n) throw new RangeError("Denominations must be positive");
  }
  if (looseMinor < 0n) throw new RangeError("Loose cash cannot be negative");
  return sumMinor(counts.map((c) => c.denominationMinor * BigInt(c.count))) + looseMinor;
}

export interface DrawerMovements {
  openingFloatMinor: bigint;
  /** Cash kept from sales: cash tendered − change. */
  cashSalesMinor: bigint;
  /** Cash tips left in the drawer (FR-BIL-11; owner decision: shown as its own line). */
  cashTipsMinor: bigint;
  payInsMinor: bigint;
  dropsMinor: bigint;
  payoutsMinor: bigint;
  cashRefundsMinor: bigint;
  /** Later floats brought from the safe the same day (Z only; owner decision 2026-12-08). */
  floatsFromSafeMinor?: bigint;
}

/** Expected cash = float + cash sales + tips + pay-ins − drops − payouts − cash refunds (§12). */
export function expectedCash(m: DrawerMovements): bigint {
  return (
    m.openingFloatMinor +
    (m.floatsFromSafeMinor ?? 0n) +
    m.cashSalesMinor +
    m.cashTipsMinor +
    m.payInsMinor -
    m.dropsMinor -
    m.payoutsMinor -
    m.cashRefundsMinor
  );
}

export type DifferenceStatus = "OK" | "SHORT" | "OVER";

export interface CloseCheck {
  expectedMinor: bigint;
  countedMinor: bigint;
  /** counted − expected: negative is short. */
  differenceMinor: bigint;
  status: DifferenceStatus;
  /** FR-CSH-07: a difference above the limit needs a manager PIN and a note. */
  needsApproval: boolean;
}

export function checkClose(
  expectedMinor: bigint,
  countedMinor: bigint,
  limitMinor: bigint,
): CloseCheck {
  if (limitMinor < 0n) throw new RangeError("Limit cannot be negative");
  const d = countedMinor - expectedMinor;
  return {
    expectedMinor,
    countedMinor,
    differenceMinor: d,
    status: d === 0n ? "OK" : d < 0n ? "SHORT" : "OVER",
    needsApproval: (d < 0n ? -d : d) > limitMinor,
  };
}

/** FR-CSH-03: warn the cashier to request a drop above the drawer limit. */
export function overDrawerLimit(cashInDrawerMinor: bigint, limitMinor: bigint): boolean {
  return cashInDrawerMinor > limitMinor;
}

/**
 * Handover (§12 step 3, W12 "After closing"): leave the float for the next
 * cashier and drop the rest to the safe.
 */
export function handover(
  countedMinor: bigint,
  floatMinor: bigint,
): { floatLeftMinor: bigint; dropMinor: bigint } {
  const floatLeft = minMinor(maxMinor(countedMinor, 0n), floatMinor);
  return { floatLeftMinor: floatLeft, dropMinor: maxMinor(countedMinor - floatLeft, 0n) };
}

/** Where an opening float comes from (owner decision 2026-12-08). */
export interface FloatExpectation {
  expectedMinor: bigint;
  /** "previous": the float the counter's last shift left; "safe": brought from the safe. */
  source: "previous" | "safe";
}

/**
 * W2 "Expected float": the float the counter's last shift left in the drawer.
 * Without one (first shift, or everything was dropped) the float comes from the
 * safe and the default float is only a guide.
 */
export function expectedFloat(
  previousFloatLeftMinor: bigint | null,
  defaultFloatMinor: bigint,
): FloatExpectation {
  return previousFloatLeftMinor !== null && previousFloatLeftMinor > 0n
    ? { expectedMinor: previousFloatLeftMinor, source: "previous" }
    : { expectedMinor: defaultFloatMinor, source: "safe" };
}

/** Counted − expected float, posted to Cash over/short; none for a float from the safe. */
export function openingDifference(countedMinor: bigint, expected: FloatExpectation): bigint {
  if (countedMinor < 0n) throw new RangeError("A float cannot be negative");
  return expected.source === "previous" ? countedMinor - expected.expectedMinor : 0n;
}
