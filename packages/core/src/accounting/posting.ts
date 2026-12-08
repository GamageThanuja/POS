import { err, ok, type Result } from "../result";
import { sumMinor } from "../math/minor";
import type { MethodKind } from "../payment/tender";

/**
 * Day journal posted at the Z report (URS §17, FR-INT-01..-03, CLAUDE.md
 * rules 5–6). Lines use account *purposes*; the database maps each purpose to
 * an account in the finance module's chart (account_mappings). A missing
 * mapping or an unbalanced journal blocks the Z report.
 *
 * Owner decisions (2026-12-08):
 * - tips → Tips payable; delivery → Delivery income; total rounding → Rounding;
 * - a refund reverses each part: Dr income by category (net of discounts),
 *   Dr service charge payable, Dr each tax, ± rounding; Cr the method's account.
 */

export type Purpose =
  | "cash_drawer"
  | "cash_safe"
  | "receivable"
  | "discounts"
  | "service_charge"
  | "delivery_income"
  | "tips_payable"
  | "rounding"
  | "over_short"
  | `clearing:${string}`
  | `sales:${string}`
  | `tax:${string}`
  | `expense:${string}`;

export interface JournalLine {
  purpose: Purpose;
  memo: string;
  debitMinor: bigint;
  creditMinor: bigint;
}

interface MethodAmount {
  methodCode: string;
  kind: MethodKind;
  amountMinor: bigint;
}

export interface RefundPosting extends MethodAmount {
  /**
   * Income reversed per report group: the refunded lines' net (after discounts)
   * minus any inclusive tax inside it, because every tax is reversed in `taxes`.
   */
  incomeByGroup: readonly { group: string; amountMinor: bigint }[];
  serviceChargeMinor: bigint;
  deliveryMinor: bigint;
  taxes: readonly { taxId: string; amountMinor: bigint }[];
  /** The refunded share of the bill's rounding (signed like the bill's). */
  roundingMinor: bigint;
}

export interface DayPostingInput {
  /** Gross sales per report group and the inclusive tax inside that gross. */
  salesByGroup: readonly { group: string; grossMinor: bigint; inclusiveTaxMinor: bigint }[];
  discountsMinor: bigint;
  serviceChargeMinor: bigint;
  /** Every tax (inclusive and exclusive) by tax id. */
  taxes: readonly { taxId: string; amountMinor: bigint }[];
  deliveryMinor: bigint;
  /** Sum of bill rounding: positive = rounded up (income). */
  roundingMinor: bigint;
  /** Amounts applied to bills (cash net of change), per method. */
  payments: readonly MethodAmount[];
  tips: readonly MethodAmount[];
  refunds: readonly RefundPosting[];
  dropsMinor: bigint;
  payInsMinor: bigint;
  payouts: readonly { category: string; amountMinor: bigint }[];
  /** Sum of shift close and opening differences: negative = short. */
  overShortMinor: bigint;
  /** Floats brought from the safe (owner decision 2026-12-08): Dr drawer, Cr safe. */
  floatsFromSafeMinor: bigint;
}

export function methodAccount(m: { methodCode: string; kind: MethodKind }): Purpose {
  if (m.kind === "cash") return "cash_drawer";
  if (m.kind === "credit") return "receivable";
  return `clearing:${m.methodCode}`;
}

export function buildDayJournal(input: DayPostingInput): JournalLine[] {
  const lines = new Map<string, JournalLine>();
  /** Positive amount = debit, negative = credit. Same purpose + memo + side merge. */
  const post = (purpose: Purpose, memo: string, signed: bigint) => {
    if (signed === 0n) return;
    const side = signed > 0n ? "Dr" : "Cr";
    const key = `${purpose}|${memo}|${side}`;
    const line = lines.get(key) ?? { purpose, memo, debitMinor: 0n, creditMinor: 0n };
    if (signed > 0n) line.debitMinor += signed;
    else line.creditMinor -= signed;
    lines.set(key, line);
  };

  // Sales: income at gross (less inclusive tax), discounts as a debit.
  for (const s of input.salesByGroup)
    post(`sales:${s.group}`, "Sales", -(s.grossMinor - s.inclusiveTaxMinor));
  post("discounts", "Discounts allowed", input.discountsMinor);
  post("service_charge", "Service charge", -input.serviceChargeMinor);
  for (const t of input.taxes) post(`tax:${t.taxId}`, "Tax", -t.amountMinor);
  post("delivery_income", "Delivery charges", -input.deliveryMinor);
  post("rounding", "Bill rounding", -input.roundingMinor);

  // Money received.
  for (const p of input.payments)
    post(methodAccount(p), `Sales receipts ${p.methodCode}`, p.amountMinor);
  for (const t of input.tips) {
    post(methodAccount(t), `Tips ${t.methodCode}`, t.amountMinor);
    post("tips_payable", "Tips owed to staff", -t.amountMinor);
  }

  // Refunds reverse each part.
  for (const r of input.refunds) {
    const parts =
      sumMinor(r.incomeByGroup.map((g) => g.amountMinor)) +
      r.serviceChargeMinor +
      r.deliveryMinor +
      sumMinor(r.taxes.map((t) => t.amountMinor)) +
      r.roundingMinor;
    if (parts !== r.amountMinor) {
      throw new RangeError(
        `Refund parts (${parts}) do not add up to the refund (${r.amountMinor})`,
      );
    }
    for (const g of r.incomeByGroup) post(`sales:${g.group}`, "Refunds", g.amountMinor);
    post("service_charge", "Refunds", r.serviceChargeMinor);
    post("delivery_income", "Refunds", r.deliveryMinor);
    for (const t of r.taxes) post(`tax:${t.taxId}`, "Refunds", t.amountMinor);
    post("rounding", "Refunds", r.roundingMinor);
    post(methodAccount(r), `Refunds ${r.methodCode}`, -r.amountMinor);
  }

  // Cash movements and the count.
  post("cash_drawer", "Floats from safe", input.floatsFromSafeMinor);
  post("cash_safe", "Floats from safe", -input.floatsFromSafeMinor);
  post("cash_safe", "Cash drops", input.dropsMinor);
  post("cash_drawer", "Cash drops", -input.dropsMinor);
  post("cash_drawer", "Pay-ins", input.payInsMinor);
  post("cash_safe", "Pay-ins", -input.payInsMinor);
  for (const p of input.payouts) {
    post(`expense:${p.category}`, "Payouts", p.amountMinor);
    post("cash_drawer", "Payouts", -p.amountMinor);
  }
  post("over_short", "Cash over/short", -input.overShortMinor);
  post("cash_drawer", "Cash over/short", input.overShortMinor);

  return [...lines.values()];
}

export type BalanceError =
  { code: "UNBALANCED"; debitMinor: bigint; creditMinor: bigint } | { code: "EMPTY" };

/** FR-INT-01: every journal balances, or the Z report is blocked with the reason. */
export function checkBalanced(
  lines: readonly JournalLine[],
): Result<{ debitMinor: bigint; creditMinor: bigint }, BalanceError> {
  if (lines.length === 0) return err({ code: "EMPTY" });
  for (const l of lines) {
    if (l.debitMinor < 0n || l.creditMinor < 0n || l.debitMinor > 0n === l.creditMinor > 0n) {
      throw new RangeError(`Journal line ${l.purpose} must have exactly one positive side`);
    }
  }
  const debit = sumMinor(lines.map((l) => l.debitMinor));
  const credit = sumMinor(lines.map((l) => l.creditMinor));
  return debit === credit
    ? ok({ debitMinor: debit, creditMinor: credit })
    : err({ code: "UNBALANCED", debitMinor: debit, creditMinor: credit });
}
