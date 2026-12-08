import { err, ok, type Result } from "../result";
import { maxMinor, sumMinor } from "../math/minor";

/**
 * Payment maths (FR-BIL-05..-08, W11). Payments are recorded, not processed.
 * Change can only come from cash: non-cash and credit tenders may not exceed
 * the amount still due, so the change never exceeds the cash handed over.
 */

export type MethodKind = "cash" | "non_cash" | "credit";

export interface Tender {
  methodCode: string;
  kind: MethodKind;
  amountMinor: bigint;
}

export interface Settlement {
  dueMinor: bigint;
  tenderedMinor: bigint;
  remainingMinor: bigint;
  changeMinor: bigint;
  /** Cash kept for the sale: cash tendered − change (drawer and reports). */
  cashAppliedMinor: bigint;
  /** Fully paid: nothing remaining. */
  complete: boolean;
}

export type TenderError =
  | { code: "NEGATIVE_AMOUNT"; methodCode: string }
  | { code: "NON_CASH_EXCEEDS_DUE"; excessMinor: bigint };

export function settle(
  dueMinor: bigint,
  tenders: readonly Tender[],
): Result<Settlement, TenderError> {
  if (dueMinor < 0n) throw new RangeError("Amount due cannot be negative");
  const negative = tenders.find((t) => t.amountMinor < 0n);
  if (negative) return err({ code: "NEGATIVE_AMOUNT", methodCode: negative.methodCode });

  const nonCash = sumMinor(tenders.filter((t) => t.kind !== "cash").map((t) => t.amountMinor));
  if (nonCash > dueMinor)
    return err({ code: "NON_CASH_EXCEEDS_DUE", excessMinor: nonCash - dueMinor });
  const cash = sumMinor(tenders.filter((t) => t.kind === "cash").map((t) => t.amountMinor));
  const tendered = nonCash + cash;
  const change = maxMinor(tendered - dueMinor, 0n);
  const remaining = maxMinor(dueMinor - tendered, 0n);
  return ok({
    dueMinor,
    tenderedMinor: tendered,
    remainingMinor: remaining,
    changeMinor: change,
    cashAppliedMinor: cash - change,
    complete: remaining === 0n,
  });
}

/**
 * Quick cash keys (FR-BIL-07): "exact" fills the remaining amount; a note
 * value adds to what has been keyed so far (W11: +1,000 / +2,000 / +5,000).
 */
export function quickCash(
  currentMinor: bigint,
  remainingMinor: bigint,
  key: "exact" | { addMinor: bigint },
): bigint {
  return key === "exact" ? remainingMinor : currentMinor + key.addMinor;
}

/** Card references store the last 4 digits only (CLAUDE.md rule 7). */
export function isValidLast4(value: string): boolean {
  return /^\d{4}$/.test(value);
}
