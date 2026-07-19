import path from "node:path";
import { prisma } from "../src/db/client.js";
import { onboardTenantFromFile } from "./add-tenant.js";
import { loadMenu } from "../src/tenant/menu.js";
import { matchMenuItem } from "../src/agent/matcher.js";
import { priceOrder, type MenuMap } from "../src/tenant/pricing.js";
import type { Tenant } from "@prisma/client";

async function ensureTenants(): Promise<{ tonys: Tenant; casaMaria: Tenant }> {
  const tonys = await prisma.tenant.findUnique({ where: { slug: "tonys" } });
  if (!tonys) throw new Error('Seed tenant "tonys" not found — run `npm run seed` first.');

  let casaMaria = await prisma.tenant.findUnique({ where: { slug: "casa-maria" } });
  if (!casaMaria) {
    casaMaria = await onboardTenantFromFile(path.join(process.cwd(), "examples", "casa-maria.json"));
  }
  return { tonys, casaMaria };
}

function toMenuMap(items: { id: string; name: string; basePriceCents: number; modifiers: { id: string; name: string; priceDeltaCents: number }[] }[]): MenuMap {
  return new Map(items.map((i) => [i.id, { id: i.id, name: i.name, basePriceCents: i.basePriceCents, modifiers: i.modifiers }]));
}

async function main() {
  const { tonys, casaMaria } = await ensureTenants();

  const tonysMenu = await loadMenu(tonys.id);
  const casaMenu = await loadMenu(casaMaria.id);

  console.log(`Tony's Pizza & Grill: ${tonysMenu.items.length} items, taxRateBps=${tonys.taxRateBps}`);
  console.log(`Casa Maria Tacos: ${casaMenu.items.length} items, taxRateBps=${casaMaria.taxRateBps}\n`);

  const checks: { label: string; pass: boolean }[] = [];

  // 1. Casa Maria's menu cannot match a Tony's-only item name.
  const casaMatchable = casaMenu.items.map((i) => ({ id: i.id, name: i.name }));
  const crossMatch = matchMenuItem("pepperoni pizza", casaMatchable);
  checks.push({ label: `Casa Maria menu cannot match "pepperoni pizza" (status=${crossMatch.status})`, pass: crossMatch.status === "not_found" });

  // 2. Pricing a Tony's item id against Casa Maria's menu map must throw.
  const tonysItem = tonysMenu.items[0]!;
  const casaMenuMap = toMenuMap(casaMenu.items);
  let crossPriceThrew = false;
  try {
    priceOrder([{ menuItemId: tonysItem.id, quantity: 1, modifierIds: [] }], casaMenuMap, casaMaria.taxRateBps);
  } catch {
    crossPriceThrew = true;
  }
  checks.push({ label: "Pricing Tony's item id against Casa Maria's menu map throws", pass: crossPriceThrew });

  // 3. Each tenant's order uses its own tax rate.
  const tonysMenuMap = toMenuMap(tonysMenu.items);
  const tonysPriced = priceOrder([{ menuItemId: tonysItem.id, quantity: 1, modifierIds: [] }], tonysMenuMap, tonys.taxRateBps);
  const casaItem = casaMenu.items[0]!;
  const casaPriced = priceOrder([{ menuItemId: casaItem.id, quantity: 1, modifierIds: [] }], casaMenuMap, casaMaria.taxRateBps);

  const tonysOrder = await prisma.order.create({
    data: {
      tenantId: tonys.id,
      callSid: `isolation-tonys-${Date.now()}`,
      itemsJson: tonysPriced.lines as unknown as object,
      subtotalCents: tonysPriced.subtotalCents,
      taxCents: tonysPriced.taxCents,
      totalCents: tonysPriced.totalCents,
      pickupName: "Isolation Test",
    },
  });
  const casaOrder = await prisma.order.create({
    data: {
      tenantId: casaMaria.id,
      callSid: `isolation-casa-${Date.now()}`,
      itemsJson: casaPriced.lines as unknown as object,
      subtotalCents: casaPriced.subtotalCents,
      taxCents: casaPriced.taxCents,
      totalCents: casaPriced.totalCents,
      pickupName: "Isolation Test",
    },
  });

  checks.push({
    label: `Tony's order used its own tax rate (${tonys.taxRateBps}bps): tax=${tonysOrder.taxCents}`,
    pass: tonysOrder.taxCents === Math.round((tonysOrder.subtotalCents * tonys.taxRateBps) / 10000),
  });
  checks.push({
    label: `Casa Maria order used its own tax rate (${casaMaria.taxRateBps}bps): tax=${casaOrder.taxCents}`,
    pass: casaOrder.taxCents === Math.round((casaOrder.subtotalCents * casaMaria.taxRateBps) / 10000),
  });

  for (const check of checks) {
    console.log(`${check.pass ? "✅" : "❌"} ${check.label}`);
  }

  // Proof queries.
  console.log("\n-- MenuItem counts by tenantId --");
  const itemCounts = await prisma.menuItem.groupBy({ by: ["tenantId"], _count: true });
  for (const row of itemCounts) console.log(`  ${row.tenantId}: ${row._count}`);

  console.log("\n-- Order counts by tenantId --");
  const orderCounts = await prisma.order.groupBy({ by: ["tenantId"], _count: true });
  for (const row of orderCounts) console.log(`  ${row.tenantId}: ${row._count}`);

  console.log("\n-- Compound FK constraints on Modifier --");
  const fkRows = await prisma.$queryRaw<{ conname: string; table_from: string; table_to: string }[]>`
    SELECT conname, conrelid::regclass::text AS table_from, confrelid::regclass::text AS table_to
    FROM pg_constraint
    WHERE contype = 'f' AND conrelid = '"Modifier"'::regclass;
  `;
  for (const row of fkRows) console.log(`  ${row.conname}: ${row.table_from} -> ${row.table_to}`);

  const allPass = checks.every((c) => c.pass);
  console.log(`\n${allPass ? "✅ ISOLATION VERIFIED" : "❌ ISOLATION FAILED"}`);

  await prisma.$disconnect();
  if (!allPass) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
