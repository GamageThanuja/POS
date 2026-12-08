import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildDayJournal,
  checkBalanced,
  methodAccount,
  type DayPostingInput,
  type JournalLine,
} from "./posting";

const rs = (n: number) => BigInt(Math.round(n * 100));

const empty: DayPostingInput = {
  salesByGroup: [],
  discountsMinor: 0n,
  serviceChargeMinor: 0n,
  taxes: [],
  deliveryMinor: 0n,
  roundingMinor: 0n,
  payments: [],
  tips: [],
  refunds: [],
  dropsMinor: 0n,
  payInsMinor: 0n,
  payouts: [],
  overShortMinor: 0n,
  floatsFromSafeMinor: 0n,
};

const find = (lines: JournalLine[], purpose: string, memo?: string) =>
  lines.filter((l) => l.purpose === purpose && (memo === undefined || l.memo === memo));

describe("buildDayJournal (URS §17)", () => {
  // The W5 bill (11,552.00 with VAT 18%) paid card 5,000 + cash 6,552 net of change.
  const w5Day: DayPostingInput = {
    ...empty,
    salesByGroup: [
      { group: "Food", grossMinor: rs(6_050), inclusiveTaxMinor: 0n },
      { group: "Beverages", grossMinor: rs(1_050), inclusiveTaxMinor: 0n },
      { group: "Bar", grossMinor: rs(1_800), inclusiveTaxMinor: 0n },
    ],
    serviceChargeMinor: rs(890),
    taxes: [{ taxId: "vat", amountMinor: rs(1_762.2) }],
    roundingMinor: -rs(0.2),
    payments: [
      { methodCode: "CARD", kind: "non_cash", amountMinor: rs(5_000) },
      { methodCode: "CASH", kind: "cash", amountMinor: rs(6_552) },
    ],
  };

  it("posts sales by category, service charge, tax and rounding against receipts, balanced", () => {
    const lines = buildDayJournal(w5Day);
    expect(find(lines, "sales:Food")[0]).toMatchObject({ creditMinor: rs(6_050) });
    expect(find(lines, "service_charge")[0]).toMatchObject({ creditMinor: rs(890) });
    expect(find(lines, "tax:vat")[0]).toMatchObject({ creditMinor: rs(1_762.2) });
    expect(find(lines, "rounding")[0]).toMatchObject({ debitMinor: rs(0.2), creditMinor: 0n });
    expect(find(lines, "clearing:CARD")[0]).toMatchObject({ debitMinor: rs(5_000) });
    expect(find(lines, "cash_drawer")[0]).toMatchObject({ debitMinor: rs(6_552) });
    expect(checkBalanced(lines)).toEqual({
      ok: true,
      value: { debitMinor: rs(11_552.2), creditMinor: rs(11_552.2) },
    });
  });

  it("discounts, delivery, customer account, tips and inclusive tax", () => {
    const lines = buildDayJournal({
      ...empty,
      salesByGroup: [{ group: "Food", grossMinor: rs(1_180), inclusiveTaxMinor: rs(180) }],
      discountsMinor: rs(100),
      taxes: [{ taxId: "vat", amountMinor: rs(180) }],
      deliveryMinor: rs(250),
      payments: [{ methodCode: "ACCOUNT", kind: "credit", amountMinor: rs(1_330) }],
      tips: [{ methodCode: "CARD", kind: "non_cash", amountMinor: rs(50) }],
    });
    expect(find(lines, "sales:Food")[0]).toMatchObject({ creditMinor: rs(1_000) });
    expect(find(lines, "discounts")[0]).toMatchObject({ debitMinor: rs(100) });
    expect(find(lines, "delivery_income")[0]).toMatchObject({ creditMinor: rs(250) });
    expect(find(lines, "receivable")[0]).toMatchObject({ debitMinor: rs(1_330) });
    expect(find(lines, "tips_payable")[0]).toMatchObject({ creditMinor: rs(50) });
    expect(find(lines, "clearing:CARD")[0]).toMatchObject({ debitMinor: rs(50) });
    expect(checkBalanced(lines).ok).toBe(true);
  });

  it("refund reverses income, service charge, tax and rounding against the method", () => {
    const lines = buildDayJournal({
      ...empty,
      refunds: [
        {
          methodCode: "CASH",
          kind: "cash",
          amountMinor: rs(1_298),
          incomeByGroup: [{ group: "Food", amountMinor: rs(1_000) }],
          serviceChargeMinor: rs(100),
          deliveryMinor: 0n,
          taxes: [{ taxId: "vat", amountMinor: rs(198) }],
          roundingMinor: 0n,
        },
        {
          methodCode: "CARD",
          kind: "non_cash",
          amountMinor: rs(10),
          incomeByGroup: [{ group: "Bar", amountMinor: rs(10.3) }],
          serviceChargeMinor: 0n,
          deliveryMinor: 0n,
          taxes: [],
          roundingMinor: -rs(0.3),
        },
      ],
    });
    expect(find(lines, "sales:Food", "Refunds")[0]).toMatchObject({ debitMinor: rs(1_000) });
    expect(find(lines, "service_charge", "Refunds")[0]).toMatchObject({ debitMinor: rs(100) });
    expect(find(lines, "tax:vat", "Refunds")[0]).toMatchObject({ debitMinor: rs(198) });
    expect(find(lines, "rounding", "Refunds")[0]).toMatchObject({ creditMinor: rs(0.3) });
    expect(find(lines, "cash_drawer", "Refunds CASH")[0]).toMatchObject({ creditMinor: rs(1_298) });
    expect(find(lines, "clearing:CARD", "Refunds CARD")[0]).toMatchObject({ creditMinor: rs(10) });
    expect(checkBalanced(lines).ok).toBe(true);
  });

  it("refunds delivery and refuses parts that don't add up (review M1 #6)", () => {
    const refund = {
      methodCode: "CARD",
      kind: "non_cash" as const,
      amountMinor: rs(1_430),
      incomeByGroup: [{ group: "Food", amountMinor: rs(1_000) }],
      serviceChargeMinor: 0n,
      deliveryMinor: rs(250),
      taxes: [{ taxId: "vat", amountMinor: rs(180) }],
      roundingMinor: 0n,
    };
    const lines = buildDayJournal({ ...empty, refunds: [refund] });
    expect(find(lines, "delivery_income", "Refunds")[0]).toMatchObject({ debitMinor: rs(250) });
    expect(checkBalanced(lines).ok).toBe(true);
    expect(() =>
      buildDayJournal({ ...empty, refunds: [{ ...refund, amountMinor: rs(1_400) }] }),
    ).toThrow(/do not add up/);
  });

  it("cash drops, pay-ins, payouts by category and shortage (P2 Z: −200 short)", () => {
    const lines = buildDayJournal({
      ...empty,
      dropsMinor: rs(150_000),
      payInsMinor: rs(2_000),
      payouts: [
        { category: "Vegetables (market)", amountMinor: rs(1_500) },
        { category: "Gas cylinder", amountMinor: rs(2_200) },
      ],
      overShortMinor: -rs(200),
    });
    expect(find(lines, "cash_safe", "Cash drops")[0]).toMatchObject({ debitMinor: rs(150_000) });
    expect(find(lines, "cash_safe", "Pay-ins")[0]).toMatchObject({ creditMinor: rs(2_000) });
    expect(find(lines, "expense:Gas cylinder")[0]).toMatchObject({ debitMinor: rs(2_200) });
    expect(find(lines, "cash_drawer", "Payouts")[0]).toMatchObject({ creditMinor: rs(3_700) });
    expect(find(lines, "over_short")[0]).toMatchObject({ debitMinor: rs(200) });
    expect(find(lines, "cash_drawer", "Cash over/short")[0]).toMatchObject({
      creditMinor: rs(200),
    });
    expect(checkBalanced(lines).ok).toBe(true);
  });

  it("a float from the safe moves cash from the safe to the drawer (owner decision 2026-12-08)", () => {
    const lines = buildDayJournal({ ...empty, floatsFromSafeMinor: rs(5_000) });
    expect(find(lines, "cash_drawer", "Floats from safe")[0]).toMatchObject({
      debitMinor: rs(5_000),
    });
    expect(find(lines, "cash_safe", "Floats from safe")[0]).toMatchObject({
      creditMinor: rs(5_000),
    });
    expect(checkBalanced(lines).ok).toBe(true);
  });

  it("an excess credits over/short", () => {
    const lines = buildDayJournal({ ...empty, overShortMinor: rs(50) });
    expect(find(lines, "over_short")[0]).toMatchObject({ creditMinor: rs(50) });
  });

  it("balances whenever receipts equal bill totals (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: -1000, max: 1000 }),
        (gross, disc, sc, rounding, cardPct, overShort) => {
          const g = gross.map(BigInt);
          const total =
            g.reduce((a, b) => a + b, 0n) - BigInt(disc) + BigInt(sc) + BigInt(rounding);
          const card = (total * BigInt(cardPct)) / 100n;
          const lines = buildDayJournal({
            ...empty,
            salesByGroup: g.map((grossMinor, i) => ({
              group: `G${i}`,
              grossMinor,
              inclusiveTaxMinor: 0n,
            })),
            discountsMinor: BigInt(disc),
            serviceChargeMinor: BigInt(sc),
            roundingMinor: BigInt(rounding),
            payments: [
              { methodCode: "CARD", kind: "non_cash", amountMinor: card },
              { methodCode: "CASH", kind: "cash", amountMinor: total - card },
            ],
            overShortMinor: BigInt(overShort),
          });
          if (lines.length > 0) expect(checkBalanced(lines).ok).toBe(true);
        },
      ),
    );
  });
});

describe("checkBalanced and accounts", () => {
  it("blocks an unbalanced or empty journal (FR-INT-01)", () => {
    expect(
      checkBalanced([
        { purpose: "cash_drawer", memo: "", debitMinor: 100n, creditMinor: 0n },
        { purpose: "sales:Food", memo: "", debitMinor: 0n, creditMinor: 90n },
      ]),
    ).toEqual({ ok: false, error: { code: "UNBALANCED", debitMinor: 100n, creditMinor: 90n } });
    expect(checkBalanced([])).toEqual({ ok: false, error: { code: "EMPTY" } });
  });

  it("rejects malformed lines", () => {
    expect(() =>
      checkBalanced([{ purpose: "rounding", memo: "", debitMinor: 1n, creditMinor: 1n }]),
    ).toThrow();
    expect(() =>
      checkBalanced([{ purpose: "rounding", memo: "", debitMinor: 0n, creditMinor: 0n }]),
    ).toThrow();
    expect(() =>
      checkBalanced([{ purpose: "rounding", memo: "", debitMinor: -1n, creditMinor: 0n }]),
    ).toThrow();
  });

  it("maps payment kinds to accounts", () => {
    expect(methodAccount({ methodCode: "CASH", kind: "cash" })).toBe("cash_drawer");
    expect(methodAccount({ methodCode: "ACCOUNT", kind: "credit" })).toBe("receivable");
    expect(methodAccount({ methodCode: "LANKAQR", kind: "non_cash" })).toBe("clearing:LANKAQR");
  });
});
