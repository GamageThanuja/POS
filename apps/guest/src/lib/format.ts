/** Minor units as "1,234.50" without floating point (CLAUDE.md rule 1), like the POS. */
export function rs(minor: string | bigint): string {
  const v = typeof minor === "bigint" ? minor : BigInt(minor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}Rs ${whole}.${(abs % 100n).toString().padStart(2, "0")}`;
}
