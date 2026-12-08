import { divRound, RoundingMode } from "../money/rounding";
import { toRatio, type Numeric, type Ratio } from "../money/decimal";

/**
 * Exact helpers on bigint minor units (cents) and rationals, used by the
 * totals, split, report and posting engines. No floats anywhere.
 */

/** gcd(a, b) for b > 0 (every caller passes a positive denominator). */
const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
};

/** Reduced rational with a positive denominator. */
export function ratio(num: bigint, den: bigint = 1n): Ratio {
  if (den === 0n) throw new RangeError("Ratio denominator is zero");
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

export function addRatio(a: Ratio, b: Ratio): Ratio {
  return ratio(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function mulRatio(a: Ratio, b: Ratio): Ratio {
  return ratio(a.num * b.num, a.den * b.den);
}

/** Rounds a rational to an integer with `mode`. */
export function roundRatio(r: Ratio, mode: RoundingMode): bigint {
  return divRound(r.num, r.den, mode);
}

/** A percentage ("18", "12.5") as an exact fraction of 1 (0.18, 0.125). */
export function percentToRatio(percent: Numeric): Ratio {
  const r = toRatio(percent);
  return ratio(r.num, r.den * 100n);
}

/** `amount × percent / 100`, rounded half up (the owner-approved rule for money). */
export function percentOf(amountMinor: bigint, percent: Numeric): bigint {
  return roundRatio(mulRatio(ratio(amountMinor), percentToRatio(percent)), RoundingMode.HALF_UP);
}

/**
 * Splits `amount` across `weights` so the parts sum exactly to `amount`
 * (largest remainder; ties to the earliest index). Weights are ≥ 0 rationals.
 * All-zero weights split evenly, so a non-zero amount is never lost.
 */
export function allocateMinor(amount: bigint, weights: readonly (bigint | Ratio)[]): bigint[] {
  if (weights.length === 0) throw new RangeError("allocateMinor needs at least one weight");
  const rs = weights.map((w) => (typeof w === "bigint" ? ratio(w) : ratio(w.num, w.den)));
  if (rs.some((r) => r.num < 0n)) throw new RangeError("allocateMinor weights must be ≥ 0");
  const den = rs.reduce((acc, r) => (acc / gcd(acc, r.den)) * r.den, 1n);
  let ints = rs.map((r) => r.num * (den / r.den));
  let total = ints.reduce((a, b) => a + b, 0n);
  if (total === 0n) {
    ints = ints.map(() => 1n);
    total = BigInt(ints.length);
  }
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const parts = ints.map((w) => (abs * w) / total);
  let leftover = abs - parts.reduce((a, b) => a + b, 0n);
  const order = ints
    .map((w, i) => ({ i, rem: (abs * w) % total }))
    .sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const { i } of order) {
    if (leftover === 0n) break;
    parts[i]! += 1n;
    leftover -= 1n;
  }
  return neg ? parts.map((p) => -p) : parts;
}

export const sumMinor = (xs: readonly bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);

export const maxMinor = (a: bigint, b: bigint): bigint => (a > b ? a : b);
export const minMinor = (a: bigint, b: bigint): bigint => (a < b ? a : b);
