import type { Discount } from "../pricing/totals";

/**
 * The percent a discount takes off its base, for the role's limit check
 * (FR-PRM-03, W18): an amount is converted and rounded up to 2 places, so a
 * discount just over the limit can't pass by rounding down.
 */
export function discountPercent(d: Discount, baseMinor: bigint): string {
  if (d.kind === "percent") return d.percent;
  if (baseMinor <= 0n || d.amountMinor >= baseMinor) return "100.00";
  const hundredths = (d.amountMinor * 10_000n + baseMinor - 1n) / baseMinor;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}
