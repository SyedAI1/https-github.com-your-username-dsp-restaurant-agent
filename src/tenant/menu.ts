import { prisma } from "../db/client.js";

export interface MenuModifierFull {
  id: string;
  group: string;
  name: string;
  priceDeltaCents: number;
}

export interface MenuItemFull {
  id: string;
  name: string;
  category: string;
  basePriceCents: number;
  available: boolean;
  altSuggestion: string | null;
  modifiers: MenuModifierFull[];
}

export interface TenantMenu {
  tenantId: string;
  items: MenuItemFull[];
  promptText: string;
}

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { menu: TenantMenu; expiresAt: number }>();

export async function loadMenu(tenantId: string): Promise<TenantMenu> {
  const cached = cache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.menu;
  }

  const rows = await prisma.menuItem.findMany({
    where: { tenantId },
    include: { modifiers: true },
    orderBy: { id: "asc" },
  });

  const items: MenuItemFull[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    basePriceCents: row.basePriceCents,
    available: row.available,
    altSuggestion: row.altSuggestion,
    modifiers: row.modifiers.map((m) => ({
      id: m.id,
      group: m.group,
      name: m.name,
      priceDeltaCents: m.priceDeltaCents,
    })),
  }));

  const menu: TenantMenu = { tenantId, items, promptText: buildPromptText(items) };
  cache.set(tenantId, { menu, expiresAt: Date.now() + CACHE_TTL_MS });
  return menu;
}

export function invalidateMenuCache(tenantId: string): void {
  cache.delete(tenantId);
}

function buildPromptText(items: MenuItemFull[]): string {
  const byCategory = new Map<string, MenuItemFull[]>();
  for (const item of items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  const sections: string[] = [];
  for (const [category, categoryItems] of byCategory) {
    const lines = categoryItems.map((item) => {
      const flag = item.available
        ? ""
        : ` [OUT OF STOCK${item.altSuggestion ? ` — suggest ${item.altSuggestion}` : ""}]`;

      const groups = new Map<string, string[]>();
      for (const mod of item.modifiers) {
        const list = groups.get(mod.group) ?? [];
        list.push(mod.name);
        groups.set(mod.group, list);
      }
      const optionText = Array.from(groups.entries())
        .map(([group, names]) => `${group}: ${names.join(", ")}`)
        .join("; ");

      return `- ${item.name}${flag}${optionText ? ` (${optionText})` : ""}`;
    });
    sections.push(`${category.toUpperCase()}:\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}
