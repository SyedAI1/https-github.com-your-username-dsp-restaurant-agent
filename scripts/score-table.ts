import { prisma } from "../src/db/client.js";
import { matchMenuItem, type MatchableItem } from "../src/agent/matcher.js";

const PHRASES = [
  // exact
  "pepperoni pizza",
  "chicken parm sub",
  "garlic knots",
  // near-exact
  "large pepperoni pizza",
  "meat lovers",
  // typos
  "peproni pizza",
  "a large peperoni pie please",
  // slang
  "lemme get a large peproni za",
  "coke",
  "hoagie",
  // partial
  "pizza",
  "sub",
  // off-menu (3)
  "sushi",
  "pad thai",
  "big mac",
];

async function main() {
  const tenant = await prisma.tenant.findUnique({ where: { slug: "tonys" } });
  if (!tenant) throw new Error('Seed tenant "tonys" not found — run `npm run seed` first.');

  const menuItems = await prisma.menuItem.findMany({ where: { tenantId: tenant.id } });
  const items: MatchableItem[] = menuItems.map((m) => ({ id: m.id, name: m.name }));

  console.log(`Score table for tenant "${tenant.name}" (${items.length} items)\n`);

  for (const phrase of PHRASES) {
    const result = matchMenuItem(phrase, items);
    console.log(`Phrase: "${phrase}"  →  decision: ${result.status}`);

    const scored = items
      .map((item) => ({ item, ...scoreOnly(phrase, item, items) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    for (const { item, score } of scored) {
      console.log(`    ${score.toString().padStart(3, " ")}  ${item.name}`);
    }
    if (result.detectedSize || result.detectedNegations.length) {
      console.log(
        `    (detectedSize=${result.detectedSize ?? "-"}, negations=[${result.detectedNegations.join(", ")}])`,
      );
    }
    console.log("");
  }

  await prisma.$disconnect();
}

// Re-run matchMenuItem against a single-item list to recover its individual score
// for table display purposes (matchMenuItem itself only returns top candidates).
function scoreOnly(phrase: string, item: MatchableItem, allItems: MatchableItem[]): { score: number } {
  const single = matchMenuItem(phrase, [item]);
  if (single.status === "match" || single.status === "ambiguous" || single.status === "candidates") {
    return { score: single.score ?? 0 };
  }
  return { score: 0 };
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
