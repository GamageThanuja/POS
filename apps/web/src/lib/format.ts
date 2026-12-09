/**
 * Money on screen: minor units (cents) as "1,234.50" (LKR, 2 decimals).
 * Never through floating point (CLAUDE.md rule 1).
 */
export function rs(minor: string | bigint): string {
  const v = typeof minor === "bigint" ? minor : BigInt(minor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${cents}`;
}

/** "1500", "1,500.5" → minor units; null when it isn't an amount. */
export function parseRupees(input: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(input.replace(/,/g, "").trim());
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}

/** Minor units → the plain string the amount keypad edits ("1500", "1500.50"). */
export function toEntry(minor: bigint): string {
  const cents = minor % 100n;
  return cents === 0n
    ? (minor / 100n).toString()
    : `${minor / 100n}.${cents.toString().padStart(2, "0")}`;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  hour: "2-digit",
  minute: "2-digit",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export const hhmm = (iso: string) => timeFmt.format(new Date(iso));
export const dateTime = (iso: string) => dateTimeFmt.format(new Date(iso));

const dayTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
/** "09 Dec, 23:47" for compact cards. */
export const dayTime = (iso: string) => dayTimeFmt.format(new Date(iso));
