import { prisma } from "../src/db/client.js";

// Claude Sonnet published per-token pricing (USD per 1M tokens). Verify against
// current pricing before relying on this for budgeting decisions.
const INPUT_COST_PER_MTOK = 3.0;
const OUTPUT_COST_PER_MTOK = 15.0;
const SHIP_BAR_USD = 0.35;

async function main() {
  const completed = await prisma.callLog.findMany({ where: { outcome: "completed" } });

  if (completed.length === 0) {
    console.log("No completed calls in CallLog yet — nothing to report.");
    await prisma.$disconnect();
    return;
  }

  const totalInTok = completed.reduce((sum, c) => sum + c.inputTokens, 0);
  const totalOutTok = completed.reduce((sum, c) => sum + c.outputTokens, 0);
  const avgInTok = totalInTok / completed.length;
  const avgOutTok = totalOutTok / completed.length;

  const totalCostUsd = (totalInTok / 1_000_000) * INPUT_COST_PER_MTOK + (totalOutTok / 1_000_000) * OUTPUT_COST_PER_MTOK;
  const avgCostUsd = totalCostUsd / completed.length;

  console.log(`Completed calls: ${completed.length}`);
  console.log(`Avg input tokens/call: ${avgInTok.toFixed(0)}`);
  console.log(`Avg output tokens/call: ${avgOutTok.toFixed(0)}`);
  console.log(`Avg cost/call: $${avgCostUsd.toFixed(4)}`);
  console.log(`Ship bar (< $${SHIP_BAR_USD.toFixed(2)}/call): ${avgCostUsd < SHIP_BAR_USD ? "✅ PASS" : "❌ FAIL"}`);

  await prisma.$disconnect();
  if (avgCostUsd >= SHIP_BAR_USD) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
