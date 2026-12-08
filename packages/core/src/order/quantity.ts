/** Order quantities are numeric(18,3) in the database and thousandths (bigint) in the totals engine. */

const QUANTITY = /^(\d+)(?:\.(\d{1,3}))?$/;

/** "1.25" → 1250n. */
export function quantityToMilli(q: string): bigint {
  const m = QUANTITY.exec(q);
  if (!m) throw new RangeError(`Not a quantity: ${q}`);
  return BigInt(m[1]!) * 1000n + BigInt((m[2] ?? "").padEnd(3, "0"));
}

/** 1250n → "1.25". */
export function milliToQuantity(milli: bigint): string {
  if (milli < 0n) throw new RangeError("Quantity cannot be negative");
  const whole = milli / 1000n;
  const frac = (milli % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
