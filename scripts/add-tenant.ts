import { readFileSync } from "node:fs";
import { z } from "zod";
import { prisma } from "../src/db/client.js";
import type { Tenant } from "@prisma/client";

const modifierSchema = z.object({
  group: z.string().min(1),
  name: z.string().min(1),
  priceDeltaCents: z.number().int().default(0),
});

const menuItemSchema = z.object({
  name: z.string().min(1),
  category: z.string().min(1),
  basePriceCents: z.number().int().nonnegative(),
  available: z.boolean().default(true),
  altSuggestion: z.string().optional(),
  modifiers: z.array(modifierSchema).default([]),
});

const tenantFileSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  twilioNumber: z.string().min(1),
  taxRateBps: z.number().int().nonnegative().default(825),
  timezone: z.string().default("America/New_York"),
  openHour: z.number().int().min(0).max(23).default(11),
  closeHour: z.number().int().min(0).max(23).default(22),
  payAtPickup: z.boolean().default(true),
  fallbackSmsNumber: z.string().optional(),
  upsellRule: z.string().optional(),
  greeting: z.string().optional(),
  menuItems: z.array(menuItemSchema).min(1),
});

export type TenantFile = z.infer<typeof tenantFileSchema>;

export async function onboardTenantFromFile(filePath: string): Promise<Tenant> {
  const raw = JSON.parse(readFileSync(filePath, "utf-8"));
  const parsed = tenantFileSchema.parse(raw);

  const tenant = await prisma.tenant.upsert({
    where: { slug: parsed.slug },
    update: {
      name: parsed.name,
      twilioNumber: parsed.twilioNumber,
      taxRateBps: parsed.taxRateBps,
      timezone: parsed.timezone,
      openHour: parsed.openHour,
      closeHour: parsed.closeHour,
      payAtPickup: parsed.payAtPickup,
      fallbackSmsNumber: parsed.fallbackSmsNumber,
      ...(parsed.upsellRule ? { upsellRule: parsed.upsellRule } : {}),
      ...(parsed.greeting ? { greeting: parsed.greeting } : {}),
    },
    create: {
      slug: parsed.slug,
      name: parsed.name,
      twilioNumber: parsed.twilioNumber,
      taxRateBps: parsed.taxRateBps,
      timezone: parsed.timezone,
      openHour: parsed.openHour,
      closeHour: parsed.closeHour,
      payAtPickup: parsed.payAtPickup,
      fallbackSmsNumber: parsed.fallbackSmsNumber,
      ...(parsed.upsellRule ? { upsellRule: parsed.upsellRule } : {}),
      ...(parsed.greeting ? { greeting: parsed.greeting } : {}),
    },
  });

  for (const item of parsed.menuItems) {
    const existing = await prisma.menuItem.findFirst({ where: { tenantId: tenant.id, name: item.name } });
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
        available: item.available,
        altSuggestion: item.altSuggestion,
      },
    });

    if (item.modifiers.length) {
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

  return tenant;
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("Usage: tsx scripts/add-tenant.ts <path-to-tenant.json>");
    process.exit(1);
  }
  const tenant = await onboardTenantFromFile(filePath);
  const itemCount = await prisma.menuItem.count({ where: { tenantId: tenant.id } });
  console.log(`Onboarded tenant "${tenant.name}" (${tenant.slug}): ${itemCount} items.`);
  await prisma.$disconnect();
}

const isMainModule = process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/add-tenant.ts") ?? false;
if (isMainModule) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
