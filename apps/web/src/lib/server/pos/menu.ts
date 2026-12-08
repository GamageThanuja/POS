import "server-only";
import type { AddonGroupRule } from "@pos/core/order";
import {
  orderTypes,
  type MenuAddonGroup,
  type MenuItem,
  type OrderType,
  type PosMenu,
} from "@pos/contracts/pos";
import type { Transaction } from "@pos/db";
import { sql } from "drizzle-orm";
import { getSetting } from "../settings";
import { loadTotalsConfig, priceListFor, totalsConfigToWire } from "./config";

/**
 * The order screen's menu (W5, FR-ORD-01, -04, -10): active categories and
 * items with their price per order type, add-on groups, sold-out flags, and
 * the payment methods. Combos are left out until FR-ORD-05 is built
 * (docs/plans/POS1.md §6).
 */
export async function loadMenu(tx: Transaction, outletId: string): Promise<PosMenu> {
  const [outlet] = await tx.execute<{ id: string; name: string }>(
    sql`select id, name from outlets where id = ${outletId}`,
  );
  const categories = await tx.execute<{ id: string; name: string; colour: string | null }>(sql`
    select id, name, colour from menu_categories
    where outlet_id = ${outletId} and archived_at is null
    order by sort, name`);

  const lists = {} as Record<OrderType, string | null>;
  for (const t of orderTypes) lists[t] = await priceListFor(tx, outletId, t);

  const items = await tx.execute<{
    id: string;
    category_id: string;
    code: string;
    name: string;
    price_minor: string;
    dine_in: string | null;
    takeaway: string | null;
    delivery: string | null;
    available_dine_in: boolean;
    available_takeaway: boolean;
    available_delivery: boolean;
    tax_group_id: string;
    sold_out: boolean | null;
    addon_group_ids: string[];
  }>(sql`
    select i.id, i.category_id, i.code, i.name, i.price_minor::text as price_minor,
           di.price_minor::text as dine_in, ta.price_minor::text as takeaway, de.price_minor::text as delivery,
           i.available_dine_in, i.available_takeaway, i.available_delivery, i.tax_group_id,
           av.sold_out,
           coalesce((select array_agg(mag.group_id order by mag.sort) from menu_item_addon_groups mag
                     where mag.item_id = i.id), '{}') as addon_group_ids
    from menu_items i
    join menu_categories c on c.id = i.category_id and c.archived_at is null
    left join price_list_items di on di.item_id = i.id and di.price_list_id = ${lists.dine_in}
    left join price_list_items ta on ta.item_id = i.id and ta.price_list_id = ${lists.takeaway}
    left join price_list_items de on de.item_id = i.id and de.price_list_id = ${lists.delivery}
    left join item_availability av on av.item_id = i.id
    where i.outlet_id = ${outletId} and i.active and i.archived_at is null and not i.is_combo
    order by c.sort, i.is_favourite desc, i.name`);

  const groups = await loadAddonGroups(tx, outletId);
  const methods = await tx.execute<{
    id: string;
    code: string;
    name: string;
    kind: "cash" | "non_cash";
    reference_mode: "none" | "last4" | "reference";
  }>(sql`
    select id, code, name, kind, reference_mode from payment_methods
    where outlet_id = ${outletId} and active and feature_flag is null and kind <> 'credit'
    order by sort, name`);

  const quick = await getSetting(tx, outletId, "quick_cash");
  const delivery = await getSetting(tx, outletId, "delivery");
  const reasons = await getSetting(tx, outletId, "reasons");

  return {
    outlet: { id: outlet!.id, name: outlet!.name },
    // Only categories with something to order (Combos stays hidden until FR-ORD-05).
    categories: categories
      .filter((c) => items.some((i) => i.category_id === c.id))
      .map((c) => ({ id: c.id, name: c.name, colour: c.colour })),
    items: items.map((i): MenuItem => ({
      id: i.id,
      categoryId: i.category_id,
      code: i.code,
      name: i.name,
      prices: {
        dine_in: i.dine_in ?? i.price_minor,
        takeaway: i.takeaway ?? i.price_minor,
        delivery: i.delivery ?? i.price_minor,
      },
      available: {
        dine_in: i.available_dine_in,
        takeaway: i.available_takeaway,
        delivery: i.available_delivery,
      },
      taxGroupId: i.tax_group_id,
      soldOut: i.sold_out === true,
      addonGroupIds: i.addon_group_ids,
    })),
    addonGroups: groups.map((g): MenuAddonGroup => ({
      id: g.id,
      name: g.name,
      required: g.required,
      minChoices: g.minChoices,
      maxChoices: g.maxChoices,
      options: g.options
        .filter((o) => o.active)
        .map((o) => ({ id: o.id, name: o.name, priceMinor: o.priceMinor.toString() })),
    })),
    paymentMethods: methods.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      kind: m.kind,
      referenceMode: m.reference_mode,
    })),
    totals: totalsConfigToWire(await loadTotalsConfig(tx, outletId)),
    quickCash: { exact: quick?.exact ?? true, notesMinor: quick?.notesMinor ?? [] },
    delivery: delivery ?? { mode: "fixed", chargeMinor: "0", zones: [] },
    voidReasons: reasons?.void ?? ["Other"],
  };
}

/** Add-on groups with every option (inactive ones too, so old lines still resolve). */
export async function loadAddonGroups(
  tx: Transaction,
  outletId: string,
): Promise<AddonGroupRule[]> {
  const rows = await tx.execute<{
    group_id: string;
    group_name: string;
    required: boolean;
    min_choices: number;
    max_choices: number;
    option_id: string | null;
    option_name: string | null;
    price_minor: string | null;
    active: boolean | null;
  }>(sql`
    select g.id as group_id, g.name as group_name, g.required, g.min_choices, g.max_choices,
           o.id as option_id, o.name as option_name, o.price_minor::text as price_minor, o.active
    from addon_groups g
    left join addon_options o on o.group_id = g.id
    where g.outlet_id = ${outletId}
    order by g.code, o.sort, o.name`);
  const byId = new Map<string, AddonGroupRule & { options: AddonGroupRule["options"][number][] }>();
  for (const r of rows) {
    let g = byId.get(r.group_id);
    if (!g) {
      g = {
        id: r.group_id,
        name: r.group_name,
        required: r.required,
        minChoices: r.min_choices,
        maxChoices: r.max_choices,
        options: [],
      };
      byId.set(r.group_id, g);
    }
    if (r.option_id)
      g.options.push({
        id: r.option_id,
        name: r.option_name!,
        priceMinor: BigInt(r.price_minor!),
        active: r.active === true,
      });
  }
  return [...byId.values()];
}
