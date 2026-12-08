import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { idColumn, money, rate, tenantId, timestamps } from "./common";
import { outlets, stations, users } from "./org";

/** Menu, add-ons, combos, price lists, taxes (URS §6, §10; FR-ADM-02..-08). */

export const ORDER_TYPES = ["dine_in", "takeaway", "delivery"] as const;

export const courses = pgTable(
  "courses",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    sort: integer().notNull().default(0),
    /** Sent with the first Send; later courses are held until fired (FR-ORD-08). */
    fireImmediately: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("courses_tenant_code_uq").on(t.tenantId, t.code)],
);

export const taxGroups = pgTable(
  "tax_groups",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("tax_groups_tenant_code_uq").on(t.tenantId, t.code)],
);

/** Taxes are data, effective-dated, inclusive or exclusive (CLAUDE.md rule 10). */
export const taxes = pgTable(
  "taxes",
  {
    id: idColumn(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    ratePercent: rate().notNull(),
    inclusive: boolean().notNull().default(false),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("taxes_tenant_code_from_uq").on(t.tenantId, t.code, t.effectiveFrom),
    check("taxes_rate_check", sql`${t.ratePercent} >= 0 and ${t.ratePercent} <= 100`),
    check(
      "taxes_range_check",
      sql`${t.effectiveTo} is null or ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
  ],
);

export const taxGroupTaxes = pgTable(
  "tax_group_taxes",
  {
    tenantId: tenantId(),
    taxGroupId: uuid()
      .notNull()
      .references(() => taxGroups.id),
    taxId: uuid()
      .notNull()
      .references(() => taxes.id),
    ...timestamps,
  },
  (t) => [primaryKey({ name: "tax_group_taxes_pk", columns: [t.taxGroupId, t.taxId] })],
);

export const menuCategories = pgTable(
  "menu_categories",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    parentId: uuid().references((): AnyPgColumn => menuCategories.id),
    name: text().notNull(),
    colour: text(),
    sort: integer().notNull().default(0),
    defaultStationId: uuid().references(() => stations.id),
    defaultCourseId: uuid().references(() => courses.id),
    /** Group for "SALES BY CATEGORY" on the Z report and the journal (P2: Food, Beverages, Bar). */
    reportGroup: text().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("menu_categories_outlet_name_uq").on(t.outletId, t.name)],
);

export const menuItems = pgTable(
  "menu_items",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    categoryId: uuid()
      .notNull()
      .references(() => menuCategories.id),
    /** Item code (W16), matched by the menu import. */
    code: text().notNull(),
    name: text().notNull(),
    ticketName: text(),
    description: text(),
    priceMinor: money().notNull(),
    /** Null → the category's default station (W16 warning). */
    stationId: uuid().references(() => stations.id),
    courseId: uuid().references(() => courses.id),
    taxGroupId: uuid()
      .notNull()
      .references(() => taxGroups.id),
    availableDineIn: boolean().notNull().default(true),
    availableTakeaway: boolean().notNull().default(true),
    availableDelivery: boolean().notNull().default(true),
    availableQr: boolean().notNull().default(true),
    isCombo: boolean().notNull().default(false),
    isFavourite: boolean().notNull().default(false),
    favouriteSort: integer(),
    photoPath: text(),
    active: boolean().notNull().default(true),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("menu_items_outlet_code_uq").on(t.outletId, t.code),
    // Codes are matched case-insensitively by the import (W16); never allow KT01 and kt01.
    uniqueIndex("menu_items_outlet_code_ci_uq").on(t.outletId, sql`lower(${t.code})`),
    check("menu_items_price_check", sql`${t.priceMinor} >= 0`),
    index("menu_items_category_idx").on(t.categoryId),
  ],
);

/** Sold out (FR-ORD-10, FR-KIT-08). One row per item. */
export const itemAvailability = pgTable("item_availability", {
  itemId: uuid()
    .primaryKey()
    .references(() => menuItems.id),
  tenantId: tenantId(),
  outletId: uuid()
    .notNull()
    .references(() => outlets.id),
  soldOut: boolean().notNull().default(false),
  soldOutBy: uuid().references(() => users.id),
  soldOutAt: timestamp({ withTimezone: true }),
  version: integer().notNull().default(1),
  ...timestamps,
});

/** Add-on (modifier) groups: required or optional, min/max choices (FR-ORD-04, FR-ADM-04). */
export const addonGroups = pgTable(
  "addon_groups",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    code: text().notNull(),
    name: text().notNull(),
    required: boolean().notNull().default(false),
    minChoices: integer().notNull().default(0),
    maxChoices: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("addon_groups_outlet_code_uq").on(t.outletId, t.code),
    check(
      "addon_groups_choices_check",
      sql`${t.minChoices} >= 0 and ${t.maxChoices} >= ${t.minChoices} and ${t.maxChoices} > 0 and (not ${t.required} or ${t.minChoices} > 0)`,
    ),
  ],
);

export const addonOptions = pgTable(
  "addon_options",
  {
    id: idColumn(),
    tenantId: tenantId(),
    groupId: uuid()
      .notNull()
      .references(() => addonGroups.id),
    name: text().notNull(),
    priceMinor: money()
      .notNull()
      .default(sql`0`),
    sort: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("addon_options_group_name_uq").on(t.groupId, t.name),
    check("addon_options_price_check", sql`${t.priceMinor} >= 0`),
  ],
);

export const menuItemAddonGroups = pgTable(
  "menu_item_addon_groups",
  {
    tenantId: tenantId(),
    itemId: uuid()
      .notNull()
      .references(() => menuItems.id),
    groupId: uuid()
      .notNull()
      .references(() => addonGroups.id),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [primaryKey({ name: "menu_item_addon_groups_pk", columns: [t.itemId, t.groupId] })],
);

/** Combo choice groups (Starter, Main, Drink…), FR-ORD-05. */
export const comboGroups = pgTable(
  "combo_groups",
  {
    id: idColumn(),
    tenantId: tenantId(),
    comboItemId: uuid()
      .notNull()
      .references(() => menuItems.id),
    name: text().notNull(),
    minChoices: integer().notNull().default(1),
    maxChoices: integer().notNull().default(1),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("combo_groups_item_name_uq").on(t.comboItemId, t.name),
    check(
      "combo_groups_choices_check",
      sql`${t.minChoices} >= 0 and ${t.maxChoices} >= ${t.minChoices} and ${t.maxChoices} > 0`,
    ),
  ],
);

/** Each choice is a real item (so it routes to its own station) with an extra charge. */
export const comboChoices = pgTable(
  "combo_choices",
  {
    id: idColumn(),
    tenantId: tenantId(),
    comboGroupId: uuid()
      .notNull()
      .references(() => comboGroups.id),
    itemId: uuid()
      .notNull()
      .references(() => menuItems.id),
    extraPriceMinor: money()
      .notNull()
      .default(sql`0`),
    sort: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("combo_choices_group_item_uq").on(t.comboGroupId, t.itemId),
    check("combo_choices_price_check", sql`${t.extraPriceMinor} >= 0`),
  ],
);

/** FR-PRM-01: alternative prices per item, chosen on the order or by order type. */
export const priceLists = pgTable(
  "price_lists",
  {
    id: idColumn(),
    tenantId: tenantId(),
    outletId: uuid()
      .notNull()
      .references(() => outlets.id),
    code: text().notNull(),
    name: text().notNull(),
    /** Order types that select this list automatically. */
    orderTypes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("price_lists_outlet_code_uq").on(t.outletId, t.code),
    uniqueIndex("price_lists_one_default_uq")
      .on(t.outletId)
      .where(sql`${t.isDefault}`),
    check(
      "price_lists_order_types_check",
      sql`${t.orderTypes} <@ array['dine_in','takeaway','delivery']::text[]`,
    ),
  ],
);

export const priceListItems = pgTable(
  "price_list_items",
  {
    tenantId: tenantId(),
    priceListId: uuid()
      .notNull()
      .references(() => priceLists.id),
    itemId: uuid()
      .notNull()
      .references(() => menuItems.id),
    priceMinor: money().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: "price_list_items_pk", columns: [t.priceListId, t.itemId] }),
    check("price_list_items_price_check", sql`${t.priceMinor} >= 0`),
  ],
);
