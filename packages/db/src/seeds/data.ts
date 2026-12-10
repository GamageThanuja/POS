/**
 * Phase 1 seed data (docs/PROMPT_PHASE1.md §5.6, docs/plans/M1.md §4).
 * Taxes and service charge are the owner's rates (2026-12-08): VAT 18%
 * exclusive and a 10% service charge on dine-in.
 * Dev PINs are for development only and are listed in README.md.
 */

/** Fixed v7-format ids so re-running the seed finds the same tenant and outlet. */
export const SEED_TENANT_ID = "019af000-0000-7000-8000-000000000001";
export const SEED_OUTLET_ID = "019af000-0000-7000-8000-000000000002";

export const outlet = {
  code: "MAIN",
  name: "Beach Park",
  address: "No. 12, Galle Road, Colombo 03",
  phone: "011 234 5678",
  taxNumber: "TIN-PLACEHOLDER",
  billHeader: "Beach Park",
  billFooter: "Thank you, come again!",
};

export const registers = [
  { code: "C1", name: "Counter 1", billPrefix: "A" },
  { code: "C2", name: "Counter 2", billPrefix: "B" },
];

/**
 * Stalls (owner 2026-12-10): one cashier sells from every stall on one bill;
 * each stall is a station with its own menu (its categories) and its own
 * kitchen screen, and sales report per stall. Codes stay stable for printers.
 */
export const stations = [
  { code: "KITCHEN", name: "Food stall", ticketLabel: "KOT", autoAccept: false, sort: 1 },
  { code: "ICE", name: "Ice cream stall", ticketLabel: "ICE CREAM", autoAccept: false, sort: 2 },
  { code: "JUICE", name: "Juice bar", ticketLabel: "JUICE", autoAccept: false, sort: 3 },
  // FR-KIT-14: "a station can be set to accept automatically (for example the bar)".
  { code: "BAR", name: "Bar", ticketLabel: "BOT", autoAccept: true, sort: 4 },
];

export const roles = [
  { code: "owner", name: "Owner / Admin" },
  { code: "manager", name: "Manager / Supervisor" },
  { code: "cashier", name: "Cashier" },
  { code: "waiter", name: "Waiter / Captain" },
  { code: "kitchen", name: "Kitchen / Bar staff" },
] as const;

/**
 * One user per role (W18 names) plus a second cashier and waiter. DEV PINs ONLY.
 * The owner and the manager also get a DEV back-office login (decision B1).
 */
export const users = [
  {
    name: "Ruwan Fernando",
    role: "owner",
    mobile: "0771000001",
    pin: "1111",
    status: "active",
    backOffice: { email: "owner@beachpark.test", password: "owner-dev-pass" },
  },
  {
    name: "Kamal Perera",
    role: "manager",
    mobile: "0771000002",
    pin: "2222",
    status: "active",
    backOffice: { email: "manager@beachpark.test", password: "manager-dev-pass" },
  },
  {
    name: "Kasun Jayawardena",
    role: "cashier",
    mobile: "0771000003",
    pin: "3333",
    status: "active",
  },
  { name: "Thanuja", role: "cashier", mobile: "0771000004", pin: "3434", status: "active" },
  { name: "Nimal Silva", role: "waiter", mobile: "0771000005", pin: "4444", status: "active" },
  {
    name: "Tharindu Rathnayake",
    role: "waiter",
    mobile: "0774129031",
    pin: "4545",
    status: "active",
  },
  {
    name: "Dilini Wickrama",
    role: "waiter",
    mobile: "0771000007",
    pin: "4646",
    status: "inactive",
  },
  { name: "Sunil Bandara", role: "kitchen", mobile: "0771000008", pin: "5555", status: "active" },
] as const;

type Shape = "square" | "round" | "oval" | "long";
export interface SeedTable {
  name: string;
  shape: Shape;
  seats: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 3 areas, 22 tables of mixed shapes (W3 layout for the Main hall). */
export const areas: { name: string; sort: number; tables: SeedTable[] }[] = [
  {
    name: "Main hall",
    sort: 1,
    tables: [
      { name: "1", shape: "square", seats: 4, x: 1, y: 1, w: 2, h: 2 },
      { name: "2", shape: "square", seats: 4, x: 4, y: 1, w: 3, h: 2 },
      { name: "3", shape: "round", seats: 4, x: 8, y: 1, w: 2, h: 2 },
      { name: "4", shape: "square", seats: 4, x: 11, y: 1, w: 2, h: 2 },
      { name: "5", shape: "long", seats: 6, x: 14, y: 1, w: 4, h: 2 },
      { name: "6", shape: "oval", seats: 6, x: 1, y: 5, w: 2, h: 3 },
      { name: "7", shape: "round", seats: 2, x: 4, y: 5, w: 2, h: 2 },
      { name: "8", shape: "square", seats: 4, x: 7, y: 5, w: 2, h: 2 },
      { name: "9", shape: "square", seats: 6, x: 10, y: 5, w: 3, h: 2 },
      { name: "10", shape: "round", seats: 4, x: 14, y: 5, w: 2, h: 2 },
      { name: "11", shape: "square", seats: 2, x: 4, y: 9, w: 2, h: 2 },
      { name: "12", shape: "square", seats: 2, x: 7, y: 9, w: 2, h: 2 },
    ],
  },
  {
    name: "Terrace",
    sort: 2,
    tables: [
      { name: "T1", shape: "round", seats: 2, x: 1, y: 1, w: 2, h: 2 },
      { name: "T2", shape: "round", seats: 2, x: 4, y: 1, w: 2, h: 2 },
      { name: "T3", shape: "square", seats: 4, x: 7, y: 1, w: 2, h: 2 },
      { name: "T4", shape: "square", seats: 4, x: 10, y: 1, w: 2, h: 2 },
      { name: "T5", shape: "long", seats: 8, x: 1, y: 4, w: 5, h: 2 },
      { name: "T6", shape: "oval", seats: 6, x: 7, y: 4, w: 3, h: 2 },
    ],
  },
  {
    name: "Window",
    sort: 3,
    tables: [
      { name: "W1", shape: "square", seats: 2, x: 1, y: 1, w: 2, h: 2 },
      { name: "W2", shape: "square", seats: 4, x: 4, y: 1, w: 2, h: 2 },
      { name: "W3", shape: "square", seats: 4, x: 7, y: 1, w: 2, h: 2 },
      { name: "W4", shape: "long", seats: 6, x: 10, y: 1, w: 4, h: 2 },
    ],
  },
];

export const courses = [
  { code: "starter", name: "Starter", sort: 1, fireImmediately: true },
  { code: "main", name: "Main", sort: 2, fireImmediately: true },
  // W5: "Watalappan · Dessert (held)" until "Fire next course" (FR-ORD-08).
  { code: "dessert", name: "Dessert", sort: 3, fireImmediately: false },
  { code: "drinks", name: "Drinks", sort: 0, fireImmediately: true },
];

export const VAT_CODE = "VAT";
export const taxes = [
  {
    code: VAT_CODE,
    name: "VAT 18%",
    ratePercent: "18.0000",
    inclusive: false,
    effectiveFrom: "2026-01-01",
  },
];
export const taxGroups = [
  { code: "STD", name: "Standard", taxCodes: [VAT_CODE] },
  { code: "EXEMPT", name: "Exempt", taxCodes: [] as string[] },
];

export const categories = [
  {
    name: "Starters",
    sort: 1,
    station: "KITCHEN",
    course: "starter",
    reportGroup: "Food",
    colour: "#f59e0b",
  },
  {
    name: "Soups",
    sort: 2,
    station: "KITCHEN",
    course: "starter",
    reportGroup: "Food",
    colour: "#f97316",
  },
  {
    name: "Rice & Kottu",
    sort: 3,
    station: "KITCHEN",
    course: "main",
    reportGroup: "Food",
    colour: "#ef4444",
  },
  {
    name: "Mains",
    sort: 4,
    station: "KITCHEN",
    course: "main",
    reportGroup: "Food",
    colour: "#dc2626",
  },
  {
    name: "Hoppers & Roti",
    sort: 5,
    station: "KITCHEN",
    course: "main",
    reportGroup: "Food",
    colour: "#b45309",
  },
  {
    name: "Combos",
    sort: 6,
    station: "KITCHEN",
    course: "main",
    reportGroup: "Food",
    colour: "#7c3aed",
  },
  {
    name: "Desserts",
    sort: 7,
    station: "KITCHEN",
    course: "dessert",
    reportGroup: "Food",
    colour: "#db2777",
  },
  {
    name: "Drinks",
    sort: 8,
    station: "JUICE",
    course: "drinks",
    reportGroup: "Beverages",
    colour: "#0891b2",
  },
  { name: "Bar", sort: 9, station: "BAR", course: "drinks", reportGroup: "Bar", colour: "#2563eb" },
  {
    name: "Smoothies",
    sort: 10,
    station: "JUICE",
    course: "drinks",
    reportGroup: "Beverages",
    colour: "#16a34a",
  },
  {
    name: "Ice cream",
    sort: 11,
    station: "ICE",
    course: "dessert",
    reportGroup: "Ice cream",
    colour: "#f472b6",
  },
] as const;

export const addonGroups = [
  {
    code: "SIZE",
    name: "Size",
    required: true,
    min: 1,
    max: 1,
    options: [
      { name: "Regular", priceRs: 0 },
      { name: "Large", priceRs: 350 },
    ],
  },
  {
    code: "EXTRAS",
    name: "Extras",
    required: false,
    min: 0,
    max: 3,
    options: [
      { name: "Cheese", priceRs: 150 },
      { name: "Egg", priceRs: 100 },
      { name: "Extra chicken", priceRs: 400 },
    ],
  },
  {
    code: "REMOVE",
    name: "Remove",
    required: false,
    min: 0,
    max: 3,
    options: [
      { name: "No onion", priceRs: 0 },
      { name: "No chilli", priceRs: 0 },
      { name: "No leeks", priceRs: 0 },
    ],
  },
  {
    code: "SPICE",
    name: "Spice level",
    required: true,
    min: 1,
    max: 1,
    options: [
      { name: "Mild", priceRs: 0 },
      { name: "Medium", priceRs: 0 },
      { name: "Hot", priceRs: 0 },
    ],
  },
  {
    code: "ICE",
    name: "Ice",
    required: false,
    min: 0,
    max: 1,
    options: [
      { name: "No ice", priceRs: 0 },
      { name: "Extra ice", priceRs: 0 },
    ],
  },
  {
    code: "TOPPING",
    name: "Toppings",
    required: false,
    min: 0,
    max: 3,
    options: [
      { name: "Chocolate sauce", priceRs: 100 },
      { name: "Cashew nuts", priceRs: 150 },
      { name: "Sprinkles", priceRs: 50 },
    ],
  },
  {
    code: "MIXER",
    name: "Mixer",
    required: false,
    min: 0,
    max: 1,
    options: [
      { name: "Coke", priceRs: 150 },
      { name: "Sprite", priceRs: 150 },
      { name: "Soda", priceRs: 100 },
      { name: "Ginger beer", priceRs: 200 },
    ],
  },
] as const;

type Category = (typeof categories)[number]["name"];
type AddonCode = (typeof addonGroups)[number]["code"];
export interface SeedItem {
  code: string;
  name: string;
  category: Category;
  priceRs: number;
  ticketName?: string;
  description?: string;
  addons?: AddonCode[];
  favourite?: number;
  taxGroup?: "STD" | "EXEMPT";
  soldOut?: boolean;
  combo?: boolean;
}

/** 75 items. Prices follow the wireframes where they show one (W5, W6, W9, W16, P1). */
export const items: SeedItem[] = [
  // Starters
  {
    code: "ST01",
    name: "Devilled Prawns",
    category: "Starters",
    priceRs: 2400,
    addons: ["SPICE"],
    favourite: 2,
  },
  {
    code: "ST02",
    name: "Devilled Chicken",
    category: "Starters",
    priceRs: 1650,
    addons: ["SPICE"],
    favourite: 9,
  },
  {
    code: "ST03",
    name: "Hot Butter Cuttlefish",
    category: "Starters",
    priceRs: 2100,
    favourite: 6,
  },
  { code: "ST04", name: "Fish Cutlets (4)", category: "Starters", priceRs: 800 },
  { code: "ST05", name: "Vegetable Spring Rolls", category: "Starters", priceRs: 750 },
  { code: "ST06", name: "Chilli Paneer", category: "Starters", priceRs: 1450, addons: ["SPICE"] },
  { code: "ST07", name: "Fried Calamari", category: "Starters", priceRs: 1850 },
  { code: "ST08", name: "Isso Wade (3)", category: "Starters", priceRs: 900 },
  // Soups
  { code: "SP01", name: "Crab Soup", category: "Soups", priceRs: 1100 },
  { code: "SP02", name: "Chicken Corn Soup", category: "Soups", priceRs: 850 },
  { code: "SP03", name: "Mulligatawny Soup", category: "Soups", priceRs: 750 },
  { code: "SP04", name: "Hot & Sour Seafood Soup", category: "Soups", priceRs: 1200 },
  // Rice & Kottu
  {
    code: "KT01",
    name: "Chicken Kottu",
    category: "Rice & Kottu",
    priceRs: 1200,
    addons: ["SIZE", "EXTRAS", "REMOVE"],
    favourite: 1,
  },
  {
    code: "KT02",
    name: "Egg Kottu",
    category: "Rice & Kottu",
    priceRs: 1050,
    addons: ["SIZE", "EXTRAS", "REMOVE"],
    favourite: 10,
  },
  {
    code: "KT03",
    name: "Cheese Kottu",
    category: "Rice & Kottu",
    priceRs: 1450,
    addons: ["SIZE", "EXTRAS", "REMOVE"],
    favourite: 11,
  },
  {
    code: "KT04",
    name: "Seafood Kottu",
    category: "Rice & Kottu",
    priceRs: 1750,
    addons: ["SIZE", "EXTRAS", "REMOVE"],
  },
  {
    code: "KT05",
    name: "Vegetable Kottu",
    category: "Rice & Kottu",
    priceRs: 950,
    addons: ["SIZE", "EXTRAS", "REMOVE"],
  },
  {
    code: "RC01",
    name: "Seafood Fried Rice",
    category: "Rice & Kottu",
    priceRs: 1650,
    addons: ["SIZE", "EXTRAS"],
    favourite: 5,
  },
  {
    code: "RC02",
    name: "Chicken Fried Rice",
    category: "Rice & Kottu",
    priceRs: 1250,
    addons: ["SIZE", "EXTRAS"],
    favourite: 8,
  },
  {
    code: "RC03",
    name: "Vegetable Fried Rice",
    category: "Rice & Kottu",
    priceRs: 950,
    addons: ["SIZE", "EXTRAS"],
  },
  {
    code: "RC04",
    name: "Mutton Biriyani",
    category: "Rice & Kottu",
    priceRs: 1850,
    soldOut: true,
    favourite: 12,
  },
  {
    code: "RC05",
    name: "Chicken Biriyani",
    category: "Rice & Kottu",
    priceRs: 1550,
    favourite: 13,
  },
  { code: "RC06", name: "Lamprais", category: "Rice & Kottu", priceRs: 1650 },
  { code: "RC07", name: "Rice & Curry (Chicken)", category: "Rice & Kottu", priceRs: 1150 },
  { code: "RC08", name: "Rice & Curry (Fish)", category: "Rice & Kottu", priceRs: 1250 },
  { code: "RC09", name: "Rice & Curry (Vegetable)", category: "Rice & Kottu", priceRs: 850 },
  // Mains
  { code: "MN01", name: "Fish & Chips", category: "Mains", priceRs: 1900 },
  { code: "MN02", name: "Grilled Seer Fish", category: "Mains", priceRs: 2800 },
  { code: "MN03", name: "Black Pork Curry", category: "Mains", priceRs: 2200, addons: ["SPICE"] },
  {
    code: "MN04",
    name: "Jaffna Crab Curry",
    category: "Mains",
    priceRs: 3800,
    addons: ["SPICE"],
    favourite: 14,
  },
  { code: "MN05", name: "Chicken Curry", category: "Mains", priceRs: 1300, addons: ["SPICE"] },
  { code: "MN06", name: "Fish Ambul Thiyal", category: "Mains", priceRs: 1600 },
  { code: "MN07", name: "Dhal & Vegetable Curry", category: "Mains", priceRs: 750 },
  { code: "MN08", name: "Prawn Curry", category: "Mains", priceRs: 2600, addons: ["SPICE"] },
  // Hoppers & Roti
  { code: "HP01", name: "Plain Hoppers (2)", category: "Hoppers & Roti", priceRs: 300 },
  { code: "HP02", name: "Egg Hopper", category: "Hoppers & Roti", priceRs: 250, favourite: 15 },
  { code: "HP03", name: "String Hoppers (10)", category: "Hoppers & Roti", priceRs: 350 },
  { code: "HP04", name: "Pol Roti (2)", category: "Hoppers & Roti", priceRs: 300 },
  { code: "HP05", name: "Paratha (2)", category: "Hoppers & Roti", priceRs: 350 },
  { code: "HP06", name: "Dosai (2)", category: "Hoppers & Roti", priceRs: 450 },
  // Combos
  {
    code: "CB01",
    name: "Rice & Curry Lunch Combo",
    category: "Combos",
    priceRs: 1950,
    combo: true,
    favourite: 16,
  },
  { code: "CB02", name: "Kottu Meal", category: "Combos", priceRs: 1650, combo: true },
  { code: "CB03", name: "Family Feast", category: "Combos", priceRs: 6500, combo: true },
  // Desserts
  { code: "DS01", name: "Watalappan", category: "Desserts", priceRs: 650, favourite: 7 },
  { code: "DS02", name: "Caramel Pudding", category: "Desserts", priceRs: 550 },
  { code: "DS03", name: "Curd & Treacle", category: "Desserts", priceRs: 600 },
  { code: "DS04", name: "Ice Cream (2 scoops)", category: "Desserts", priceRs: 500 },
  { code: "DS05", name: "Chocolate Biscuit Pudding", category: "Desserts", priceRs: 700 },
  { code: "DS06", name: "Fruit Salad", category: "Desserts", priceRs: 650 },
  // Drinks
  {
    code: "JC01",
    name: "Fresh Lime Juice",
    category: "Drinks",
    priceRs: 350,
    addons: ["ICE"],
    favourite: 3,
  },
  { code: "JC02", name: "Woodapple Juice", category: "Drinks", priceRs: 400, addons: ["ICE"] },
  { code: "JC03", name: "Passion Fruit Juice", category: "Drinks", priceRs: 450, addons: ["ICE"] },
  { code: "JC04", name: "King Coconut", category: "Drinks", priceRs: 300 },
  { code: "JC05", name: "Iced Tea", category: "Drinks", priceRs: 350, addons: ["ICE"] },
  { code: "JC06", name: "Ceylon Tea", category: "Drinks", priceRs: 250 },
  { code: "JC07", name: "Iced Coffee", category: "Drinks", priceRs: 550, addons: ["ICE"] },
  { code: "JC08", name: "Coca-Cola 330ml", category: "Drinks", priceRs: 300 },
  { code: "JC09", name: "Mineral Water 1L", category: "Drinks", priceRs: 200, taxGroup: "EXEMPT" },
  { code: "JC10", name: "Faluda", category: "Drinks", priceRs: 650 },
  // Juice bar smoothies (owner 2026-12-10)
  { code: "SM01", name: "Mango Smoothie", category: "Smoothies", priceRs: 600, addons: ["ICE"] },
  { code: "SM02", name: "Avocado Smoothie", category: "Smoothies", priceRs: 650 },
  { code: "SM03", name: "Banana Milkshake", category: "Smoothies", priceRs: 550, addons: ["ICE"] },
  // Ice cream stall (owner 2026-12-10)
  {
    code: "IC01",
    name: "Vanilla Cone",
    category: "Ice cream",
    priceRs: 300,
    addons: ["TOPPING"],
  },
  {
    code: "IC02",
    name: "Chocolate Cone",
    category: "Ice cream",
    priceRs: 350,
    addons: ["TOPPING"],
  },
  {
    code: "IC03",
    name: "Strawberry Cup",
    category: "Ice cream",
    priceRs: 350,
    addons: ["TOPPING"],
  },
  {
    code: "IC04",
    name: "Waffle Cone (2 scoops)",
    category: "Ice cream",
    priceRs: 550,
    addons: ["TOPPING"],
  },
  {
    code: "IC05",
    name: "Chocolate Sundae",
    category: "Ice cream",
    priceRs: 750,
    addons: ["TOPPING"],
  },
  { code: "IC06", name: "Banana Split", category: "Ice cream", priceRs: 850 },
  // Bar
  { code: "BR01", name: "Lion Lager 625ml", category: "Bar", priceRs: 900, favourite: 4 },
  { code: "BR02", name: "Lion Stout 625ml", category: "Bar", priceRs: 1000 },
  { code: "BR03", name: "Carlsberg 500ml", category: "Bar", priceRs: 950 },
  { code: "BR04", name: "Arrack (shot)", category: "Bar", priceRs: 450, addons: ["MIXER"] },
  { code: "BR05", name: "Arrack Sour", category: "Bar", priceRs: 1200 },
  { code: "BR06", name: "Pol Toddy", category: "Bar", priceRs: 600 },
  { code: "BR07", name: "House Wine (glass)", category: "Bar", priceRs: 1500 },
];

/** Combo choice groups (FR-ORD-05): each choice is a real item, routed to its own station. */
export const combos: {
  combo: string;
  groups: { name: string; choices: { item: string; extraRs: number }[] }[];
}[] = [
  {
    combo: "CB01",
    groups: [
      {
        name: "Main",
        choices: [
          { item: "RC07", extraRs: 0 },
          { item: "RC08", extraRs: 100 },
          { item: "RC09", extraRs: 0 },
        ],
      },
      {
        name: "Drink",
        choices: [
          { item: "JC01", extraRs: 0 },
          { item: "JC05", extraRs: 0 },
          { item: "JC08", extraRs: 50 },
        ],
      },
    ],
  },
  {
    combo: "CB02",
    groups: [
      {
        name: "Kottu",
        choices: [
          { item: "KT01", extraRs: 0 },
          { item: "KT02", extraRs: 0 },
          { item: "KT03", extraRs: 200 },
        ],
      },
      {
        name: "Drink",
        choices: [
          { item: "JC01", extraRs: 0 },
          { item: "JC08", extraRs: 0 },
        ],
      },
    ],
  },
  {
    combo: "CB03",
    groups: [
      {
        name: "Starter",
        choices: [
          { item: "ST04", extraRs: 0 },
          { item: "ST05", extraRs: 0 },
        ],
      },
      {
        name: "Main",
        choices: [
          { item: "RC01", extraRs: 0 },
          { item: "RC05", extraRs: 300 },
        ],
      },
      {
        name: "Dessert",
        choices: [
          { item: "DS01", extraRs: 0 },
          { item: "DS04", extraRs: 0 },
        ],
      },
      {
        name: "Drink",
        choices: [
          { item: "JC01", extraRs: 0 },
          { item: "JC02", extraRs: 0 },
        ],
      },
    ],
  },
];

/** Two price lists (FR-PRM-01): Standard uses menu prices; Delivery adds 10% (rounded up to Rs. 10). */
export const priceLists = [
  {
    code: "STANDARD",
    name: "Standard",
    orderTypes: ["dine_in", "takeaway"],
    isDefault: true,
    markupPercent: 0,
  },
  {
    code: "DELIVERY",
    name: "Delivery",
    orderTypes: ["delivery"],
    isDefault: false,
    markupPercent: 10,
  },
] as const;

export const paymentMethods = [
  { code: "CASH", name: "Cash", kind: "cash", referenceMode: "none", sort: 1 },
  { code: "CARD", name: "Card", kind: "non_cash", referenceMode: "last4", sort: 2 },
  {
    code: "LANKAQR",
    name: "LankaQR / wallet",
    kind: "non_cash",
    referenceMode: "reference",
    sort: 3,
  },
  { code: "BANK", name: "Bank transfer", kind: "non_cash", referenceMode: "reference", sort: 4 },
  { code: "ACCOUNT", name: "Customer account", kind: "credit", referenceMode: "none", sort: 5 },
  // Phase 2 (FR-PRM-05, -07): present but inactive behind feature flags.
  {
    code: "GIFT",
    name: "Gift card",
    kind: "non_cash",
    referenceMode: "reference",
    sort: 6,
    featureFlag: "giftCards",
  },
  {
    code: "POINTS",
    name: "Loyalty points",
    kind: "non_cash",
    referenceMode: "none",
    sort: 7,
    featureFlag: "loyalty",
  },
] as const;

export const payoutCategories = [
  "Vegetables (market)",
  "Fish market",
  "Gas cylinder",
  "Staff meals",
  "Transport",
  "Repairs",
  "Other",
];

/** Printer names match apps/print-agent/config.json ("receipt", "kitchen", "bar"). */
export const printers = [
  {
    name: "Counter 1 printer",
    agentPrinterName: "receipt",
    connection: "usb",
    address: "\\\\localhost\\POS80",
    register: "C1",
    reports: ["x", "shift", "z"],
  },
  {
    name: "Counter 2 printer",
    agentPrinterName: "receipt2",
    connection: "usb",
    address: "\\\\localhost\\POS80B",
    register: "C2",
    reports: ["x", "shift"],
  },
  {
    name: "Kitchen printer",
    agentPrinterName: "kitchen",
    connection: "network",
    address: "192.168.1.50:9100",
    station: "KITCHEN",
    reports: [],
  },
  {
    name: "Bar printer",
    agentPrinterName: "bar",
    connection: "bluetooth",
    address: "COM5",
    station: "BAR",
    reports: [],
  },
] as const;

const rsMinor = (rs: number) => String(rs * 100);

export const settings = {
  service_charge: { ratePercent: "10", orderTypes: ["dine_in"] },
  // Owner 2026-12-09: no total rounding; bills are charged to the cent (increment 1 cent).
  rounding: { incrementMinor: "1" },
  quick_cash: {
    exact: true,
    notesMinor: [rsMinor(1000), rsMinor(2000), rsMinor(5000)],
    smartSuggestions: false,
  },
  cash: {
    defaultFloatMinor: rsMinor(5000),
    drawerLimitMinor: rsMinor(50_000),
    differenceLimitMinor: rsMinor(500),
    blindClose: false,
    denominationsMinor: [5000, 2000, 1000, 500, 100, 50, 20, 10, 5, 2, 1].map(rsMinor),
    looseCoins: true,
  },
  kds: { estimateChoicesMin: [10, 15, 20, 30], recallWindowMin: 30 },
  ordering: {
    orderNumberStart: 1001,
    prebillButton: true,
    idleLockSeconds: 900, // owner 2026-12-11: 15 minutes
    requireKitchenAcceptance: true,
  },
  billing: { copiesAfterPayment: 1, tips: true },
  delivery: { mode: "fixed", chargeMinor: rsMinor(250), zones: [] },
  open_items: { defaultTaxGroup: "STD", reportGroup: "Open items" },
  booking: { slotMinutes: 90, reservedSoonMinutes: 60, noShowAfterMinutes: 15 },
  posting: { mode: "per_day" },
  reasons: {
    // FR-VOID-01 list.
    void: [
      "Customer changed mind",
      "Wrong item entered",
      "Quality issue (wastage)",
      "Took too long",
      "Staff error",
      "Other",
    ],
    discount: ["Regular customer", "Staff meal", "Service recovery", "Manager special", "Other"],
    refund: ["Quality complaint", "Wrong item served", "Overcharged", "Other"],
    reject: ["Out of stock", "Equipment problem", "Other"],
  },
  auth: {
    lockoutAttempts: 5,
    lockoutSeconds: 300,
    sessionMaxHours: 14,
    approvalTtlSeconds: 120,
    pairingTtlMinutes: 15,
  },
  features: {
    coupons: false,
    giftCards: false,
    loyalty: false,
    qrOrdering: false,
    onlineBooking: false,
  },
  qr: { approveEveryRound: true },
} as const;

export const SETTINGS_EFFECTIVE_FROM = "2026-01-01T00:00:00+05:30";

/** Placeholder chart of accounts for the finance module (URS §17); codes to be mapped by the accountant. */
export const accounts = [
  { code: "1010", name: "Cash in drawer", type: "asset", purposes: ["cash_drawer"] },
  { code: "1020", name: "Cash in safe", type: "asset", purposes: ["cash_safe"] },
  { code: "1110", name: "Card clearing", type: "asset", purposes: ["clearing:CARD"] },
  {
    code: "1120",
    name: "LankaQR / wallet clearing",
    type: "asset",
    purposes: ["clearing:LANKAQR"],
  },
  { code: "1130", name: "Bank transfer clearing", type: "asset", purposes: ["clearing:BANK"] },
  { code: "1200", name: "Accounts receivable", type: "asset", purposes: ["receivable"] },
  { code: "2100", name: "Service charge payable", type: "liability", purposes: ["service_charge"] },
  { code: "2200", name: "VAT payable", type: "liability", purposes: [`tax:${VAT_CODE}`] },
  { code: "2300", name: "Tips payable", type: "liability", purposes: ["tips_payable"] },
  { code: "4010", name: "Sales - Food", type: "income", purposes: ["sales:Food"] },
  { code: "4020", name: "Sales - Beverages", type: "income", purposes: ["sales:Beverages"] },
  { code: "4030", name: "Sales - Bar", type: "income", purposes: ["sales:Bar"] },
  { code: "4040", name: "Sales - Open items", type: "income", purposes: ["sales:Open items"] },
  { code: "4100", name: "Delivery income", type: "income", purposes: ["delivery_income"] },
  { code: "4900", name: "Rounding", type: "income", purposes: ["rounding"] },
  { code: "5100", name: "Discounts allowed", type: "expense", purposes: ["discounts"] },
  { code: "5900", name: "Cash over / short", type: "expense", purposes: ["over_short"] },
  ...payoutCategories.map((c, i) => ({
    code: String(6010 + i * 10),
    name: `Expense - ${c}`,
    type: "expense",
    purposes: [`expense:${c}`],
  })),
] as const;

export const customers = [
  {
    name: "Kasun Perera",
    phone: "+94771234567",
    email: "kasun.perera@example.com",
    address: "45 Flower Road, Colombo 07",
    taxNumber: null,
    creditAllowed: false,
    creditLimitRs: 0,
  },
  {
    name: "Ocean View Holdings (Pvt) Ltd",
    phone: "+94112345678",
    email: "accounts@example.com",
    address: "88 Marine Drive, Colombo 03",
    taxNumber: "VAT-PLACEHOLDER-001",
    creditAllowed: true,
    creditLimitRs: 100_000,
  },
];
