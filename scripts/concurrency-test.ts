const TARGET = process.env.CHAT_URL ?? "http://localhost:3000/chat";

// Five distinct pizzas, each with an explicit size (skips the size-clarification turn) and
// none in the tenant's upsell category (drink/side), so a session's own reply can't
// organically mention another session's item via a normal upsell suggestion.
const ITEMS = [
  "small pepperoni pizza",
  "small margherita pizza",
  "small cheese pizza",
  "small veggie pizza",
  "small BBQ chicken pizza",
];
const ITEM_NAMES = ["Pepperoni Pizza", "Margherita Pizza", "Cheese Pizza", "Veggie Pizza", "BBQ Chicken Pizza"];

interface ChatResponse {
  reply: string;
}

async function chat(sessionId: string, message: string): Promise<ChatResponse> {
  const res = await fetch(TARGET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, tenantSlug: "tonys", message }),
  });
  if (!res.ok) {
    throw new Error(`chat failed: ${res.status} ${await res.text()}`);
  }
  return res.json() as Promise<ChatResponse>;
}

async function main() {
  const sessionIds = ITEMS.map((_, i) => `concurrency-${i}-${Date.now()}`);

  // Turn 1: 5 simultaneous sessions each order a different pizza.
  await Promise.all(sessionIds.map((id, i) => chat(id, `Can I get a ${ITEMS[i]} for pickup?`)));

  // Turn 2: ask each session, in parallel, what it just ordered — a legitimate in-domain
  // question the agent should answer from its own conversation history.
  const replies = await Promise.all(sessionIds.map((id) => chat(id, "Just to confirm, what pizza did I just order?")));

  const distinctSessions = new Set(sessionIds).size === sessionIds.length;

  let noCrossTalk = true;
  replies.forEach((r, i) => {
    const lower = r.reply.toLowerCase();
    const hasOwnItem = lower.includes(ITEM_NAMES[i]!.toLowerCase());
    const hasOtherItem = ITEM_NAMES.some((name, j) => j !== i && lower.includes(name.toLowerCase()));
    const pass = hasOwnItem && !hasOtherItem;
    if (!pass) noCrossTalk = false;
    console.log(`${pass ? "✅" : "❌"} session ${i} (${ITEM_NAMES[i]}) — reply="${r.reply}"`);
  });

  console.log(`\ndistinct sessions: ${distinctSessions ? "✅" : "❌"} (${sessionIds.length} unique ids)`);
  console.log(`zero cross-talk: ${noCrossTalk ? "✅" : "❌"}`);

  if (!distinctSessions || !noCrossTalk) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
