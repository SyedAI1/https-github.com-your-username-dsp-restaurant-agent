import { prisma } from "./client.js";

interface ModifierSeed {
  group: string;
  name: string;
  priceDeltaCents: number;
}

interface MenuItemSeed {
  name: string;
  category: string;
  basePriceCents: number;
  available?: boolean;
  altSuggestion?: string;
  modifiers?: ModifierSeed[];
}

const PIZZA_SIZE_MODIFIERS: ModifierSeed[] = [
  { group: "size", name: "Small", priceDeltaCents: 0 },
  { group: "size", name: "Medium", priceDeltaCents: 300 },
  { group: "size", name: "Large", priceDeltaCents: 500 },
];

const PIZZA_TOPPING_MODIFIERS: ModifierSeed[] = [
  { group: "topping", name: "Extra Cheese", priceDeltaCents: 200 },
  { group: "topping", name: "Mushrooms", priceDeltaCents: 150 },
  { group: "topping", name: "Onions", priceDeltaCents: 150 },
  { group: "topping", name: "Sausage", priceDeltaCents: 200 },
  { group: "topping", name: "Jalapeños", priceDeltaCents: 150 },
];

const SUB_OPTION_MODIFIERS: ModifierSeed[] = [
  { group: "option", name: "Toasted", priceDeltaCents: 0 },
  { group: "option", name: "Extra Meat", priceDeltaCents: 300 },
];

const SALAD_OPTION_MODIFIERS: ModifierSeed[] = [
  { group: "option", name: "Add Chicken", priceDeltaCents: 400 },
];

const WING_SAUCE_MODIFIERS: ModifierSeed[] = [
  { group: "option", name: "Buffalo", priceDeltaCents: 0 },
  { group: "option", name: "BBQ", priceDeltaCents: 0 },
  { group: "option", name: "Plain", priceDeltaCents: 0 },
];

const SODA_FLAVOR_MODIFIERS: ModifierSeed[] = [
  { group: "option", name: "Coke", priceDeltaCents: 0 },
  { group: "option", name: "Sprite", priceDeltaCents: 0 },
  { group: "option", name: "Root Beer", priceDeltaCents: 0 },
];

const menuItems: MenuItemSeed[] = [
  // PIZZAS (8)
  { name: "Pepperoni Pizza", category: "Pizzas", basePriceCents: 1299, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  { name: "Margherita Pizza", category: "Pizzas", basePriceCents: 1199, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  { name: "Meat Lovers Pizza", category: "Pizzas", basePriceCents: 1599, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  { name: "Veggie Pizza", category: "Pizzas", basePriceCents: 1299, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  { name: "BBQ Chicken Pizza", category: "Pizzas", basePriceCents: 1499, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  {
    name: "Hawaiian Pizza",
    category: "Pizzas",
    basePriceCents: 1399,
    available: false,
    altSuggestion: "BBQ Chicken Pizza",
    modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS],
  },
  { name: "Cheese Pizza", category: "Pizzas", basePriceCents: 1199, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },
  { name: "Buffalo Chicken Pizza", category: "Pizzas", basePriceCents: 1499, modifiers: [...PIZZA_SIZE_MODIFIERS, ...PIZZA_TOPPING_MODIFIERS] },

  // SUBS (5)
  { name: "Italian Sub", category: "Subs", basePriceCents: 1099, modifiers: [...SUB_OPTION_MODIFIERS] },
  { name: "Meatball Sub", category: "Subs", basePriceCents: 1099, modifiers: [...SUB_OPTION_MODIFIERS] },
  { name: "Chicken Parm Sub", category: "Subs", basePriceCents: 1199, modifiers: [...SUB_OPTION_MODIFIERS] },
  { name: "Philly Cheesesteak Sub", category: "Subs", basePriceCents: 1299, modifiers: [...SUB_OPTION_MODIFIERS] },
  { name: "Veggie Sub", category: "Subs", basePriceCents: 999, modifiers: [...SUB_OPTION_MODIFIERS] },

  // SALADS (3)
  { name: "Caesar Salad", category: "Salads", basePriceCents: 899, modifiers: [...SALAD_OPTION_MODIFIERS] },
  { name: "Garden Salad", category: "Salads", basePriceCents: 799, modifiers: [...SALAD_OPTION_MODIFIERS] },
  { name: "Greek Salad", category: "Salads", basePriceCents: 899, modifiers: [...SALAD_OPTION_MODIFIERS] },

  // SIDES (4)
  { name: "Garlic Knots", category: "Sides", basePriceCents: 599 },
  { name: "Mozzarella Sticks", category: "Sides", basePriceCents: 799 },
  { name: "French Fries", category: "Sides", basePriceCents: 499 },
  { name: "Chicken Wings 10pc", category: "Sides", basePriceCents: 1299, modifiers: [...WING_SAUCE_MODIFIERS] },

  // DRINKS (3)
  { name: "Fountain Soda", category: "Drinks", basePriceCents: 249, modifiers: [...SODA_FLAVOR_MODIFIERS] },
  { name: "Bottled Water", category: "Drinks", basePriceCents: 199 },
  { name: "Iced Tea", category: "Drinks", basePriceCents: 299 },

  // DESSERTS (2)
  { name: "Cannoli", category: "Desserts", basePriceCents: 499 },
  {
    name: "Tiramisu",
    category: "Desserts",
    basePriceCents: 699,
    available: false,
    altSuggestion: "Cannoli",
  },
];

async function main() {
  const tenant = await prisma.tenant.upsert({
    where: { slug: "tonys" },
    update: {},
    create: {
      slug: "tonys",
      name: "Tony's Pizza & Grill",
      twilioNumber: "+15555550100",
      taxRateBps: 825,
      timezone: "America/New_York",
      openHour: 11,
      closeHour: 22,
      payAtPickup: true,
      fallbackSmsNumber: "+15555550199",
    },
  });

  for (const item of menuItems) {
    const existing = await prisma.menuItem.findFirst({
      where: { tenantId: tenant.id, name: item.name },
    });
    if (existing) {
      await prisma.modifier.deleteMany({ where: { tenantId: tenant.id, menuItemId: existing.id } });
      await prisma.menuItem.delete({ where: { id: existing.id } });
    }

    const created = await prisma.menuItem.create({
      data: {
        tenantId: tenant.id,
        name: item.name,
        category: item.category,
        basePriceCents: item.basePriceCents,
        available: item.available ?? true,
        altSuggestion: item.altSuggestion,
      },
    });

    if (item.modifiers?.length) {
      await prisma.modifier.createMany({
        data: item.modifiers.map((m) => ({
          tenantId: tenant.id,
          menuItemId: created.id,
          group: m.group,
          name: m.name,
          priceDeltaCents: m.priceDeltaCents,
        })),
      });
    }
  }

  const itemCount = await prisma.menuItem.count({ where: { tenantId: tenant.id } });
  const outOfStockCount = await prisma.menuItem.count({ where: { tenantId: tenant.id, available: false } });

  console.log(`Seeded tenant "${tenant.name}" (${tenant.slug}): ${itemCount} items, ${outOfStockCount} 86'd.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
