import "server-only";
import { localDate } from "@pos/core/cash/day";
import type { OrderType, TotalsConfig } from "@pos/core/pricing";
import type { TotalsConfigWire } from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { HttpError } from "../http";
import { getSetting } from "../settings";

/**
 * The totals engine's configuration for an outlet now (CLAUDE.md rules 10, 11):
 * taxes effective today in Asia/Colombo with their tax groups, the service
 * charge and the total rounding. Rates are data, read on every bill.
 */
export async function loadTotalsConfig(
  tx: Transaction,
  outletId: string,
  now = new Date(),
): Promise<TotalsConfig> {
  const today = localDate(now);
  const taxes = await tx.execute<{
    id: string;
    name: string;
    rate_percent: string;
    inclusive: boolean;
    groups: string[];
  }>(sql`
    select t.id, t.name, t.rate_percent::text as rate_percent, t.inclusive,
           coalesce(array_agg(tgt.tax_group_id) filter (where tgt.tax_group_id is not null), '{}') as groups
    from taxes t
    left join tax_group_taxes tgt on tgt.tax_id = t.id
    where t.effective_from <= ${today} and (t.effective_to is null or t.effective_to > ${today})
    group by t.id
    order by t.sort, t.code`);
  const sc = await getSetting(tx, outletId, "service_charge");
  const rounding = await getSetting(tx, outletId, "rounding");
  if (!rounding) throw new HttpError(500, "internal", "Rounding settings are missing.");
  return {
    serviceCharge:
      sc && Number(sc.ratePercent) > 0
        ? { ratePercent: sc.ratePercent, orderTypes: sc.orderTypes }
        : null,
    taxes: taxes.map((t) => ({
      id: t.id,
      name: t.name,
      ratePercent: t.rate_percent,
      inclusive: t.inclusive,
      taxGroupIds: t.groups,
    })),
    roundingIncrementMinor: BigInt(rounding.incrementMinor),
  };
}

export function totalsConfigToWire(c: TotalsConfig): TotalsConfigWire {
  return {
    serviceCharge: c.serviceCharge
      ? { ratePercent: c.serviceCharge.ratePercent, orderTypes: [...c.serviceCharge.orderTypes] }
      : null,
    taxes: c.taxes.map((t) => ({ ...t, taxGroupIds: [...t.taxGroupIds] })),
    roundingIncrementMinor: c.roundingIncrementMinor.toString(),
  };
}

/** The price list chosen automatically for an order type (FR-PRM-01), else the default list. */
export async function priceListFor(
  tx: Transaction,
  outletId: string,
  type: OrderType,
): Promise<string | null> {
  const [row] = await tx.execute<{ id: string }>(sql`
    select id from price_lists
    where outlet_id = ${outletId} and active and (${type} = any(order_types) or is_default)
    order by (${type} = any(order_types)) desc, is_default desc, code
    limit 1`);
  return row?.id ?? null;
}

/** A price list picked on an order must be this outlet's and active (FR-PRM-01). */
export async function checkPriceList(
  tx: Transaction,
  outletId: string,
  priceListId: string,
): Promise<string> {
  const [row] = await tx.execute<{ id: string }>(sql`
    select id from price_lists where id = ${priceListId} and outlet_id = ${outletId} and active`);
  if (!row) throw new HttpError(400, "bad_request", "That price list isn't available");
  return row.id;
}
