/**
 * Document numbers. Bills are sequential per register and never reused
 * (FR-BIL-13); orders are numbered per business day (FR-ORD-15); Z, X and
 * shift reports have their own sequences (FR-CSH-10, P2).
 */

function positive(n: number | bigint, what: string): bigint {
  const v = BigInt(n);
  if (v < 1n) throw new RangeError(`${what} must be ≥ 1`);
  return v;
}

const pad = (n: bigint, width: number) => n.toString().padStart(width, "0");

/** "A-004812": register bill prefix + 6 digits (grows beyond 999,999). */
export function formatBillNumber(prefix: string, n: number | bigint): string {
  if (!/^[A-Z0-9]{1,4}$/.test(prefix))
    throw new RangeError("Bill prefix must be 1–4 letters or digits");
  return `${prefix}-${pad(positive(n, "Bill number"), 6)}`;
}

export type ReportKind = "Z" | "X" | "S";

/** "Z-0042", "X-0187", "S-0311" (P2). */
export function formatReportNumber(kind: ReportKind, n: number | bigint): string {
  return `${kind}-${pad(positive(n, "Report number"), 4)}`;
}

/** Order numbers restart each business day at the outlet's start value (e.g. 1001). */
export function orderNumber(startAt: number, sequence: number): number {
  if (!Number.isSafeInteger(startAt) || startAt < 1) throw new RangeError("startAt must be ≥ 1");
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new RangeError("sequence must be ≥ 1");
  return startAt + sequence - 1;
}

/**
 * Offline number blocks (FR-OFF-03): a terminal reserves [start, end] while
 * online and issues numbers from it offline, so numbers never clash.
 */
export interface NumberBlock {
  start: bigint;
  end: bigint;
  /** Next number to issue from the block. */
  next: bigint;
}

export function reserveBlock(
  nextFree: bigint,
  size: number,
): { block: NumberBlock; nextFree: bigint } {
  positive(nextFree, "nextFree");
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Block size must be ≥ 1");
  const end = nextFree + BigInt(size) - 1n;
  return { block: { start: nextFree, end, next: nextFree }, nextFree: end + 1n };
}

/** Takes the next number, or null when the block is used up. */
export function takeFromBlock(block: NumberBlock): { number: bigint; block: NumberBlock } | null {
  if (block.next > block.end) return null;
  return { number: block.next, block: { ...block, next: block.next + 1n } };
}

/** Remaining numbers in a block (top it up below a threshold). */
export const blockRemaining = (block: NumberBlock): bigint => block.end - block.next + 1n;
