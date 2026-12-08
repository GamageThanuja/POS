import type { TotalsConfig, TotalsLineInput } from "./totals";

/**
 * Wireframe fixtures shared by tests. Seed rates are the owner-approved
 * placeholders (2026-12-07): VAT 18% exclusive, service charge 10% dine-in
 * only, total rounded to Rs. 1.
 */
export const seedConfig: TotalsConfig = {
  serviceCharge: { ratePercent: "10", orderTypes: ["dine_in"] },
  taxes: [{ id: "vat", name: "VAT", ratePercent: "18", inclusive: false, taxGroupIds: ["STD"] }],
  roundingIncrementMinor: 100n,
};

export function fixtureLine(
  id: string,
  qty: number,
  priceRs: number,
  extra: Partial<TotalsLineInput> = {},
): TotalsLineInput {
  return {
    id,
    qtyMilli: BigInt(qty) * 1000n,
    unitPriceMinor: BigInt(priceRs) * 100n,
    taxGroupId: "STD",
    ...extra,
  };
}

/**
 * W5 order screen, Table 5: subtotal 8,900.00 (the voided Fish & Chips is excluded).
 * W5 prints the kottu line as 2 × … 3,000.00, so 1,500.00 each is used as drawn.
 */
export const w5Lines: TotalsLineInput[] = [
  fixtureLine("kottu", 2, 1500),
  fixtureLine("prawns", 1, 2400),
  fixtureLine("lime", 3, 350),
  fixtureLine("lager", 2, 900),
  fixtureLine("watalappan", 1, 650),
];
