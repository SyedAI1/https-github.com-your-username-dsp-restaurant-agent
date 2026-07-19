const TARGET = process.env.CHAT_URL ?? "http://localhost:3000/chat";
const CODES = ["ALPHA1", "BRAVO2", "CHARLIE3", "DELTA4", "ECHO5"];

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
  const sessionIds = CODES.map((_, i) => `concurrency-${i}-${Date.now()}`);

  // Turn 1: give each of 5 simultaneous sessions a distinct code word.
  await Promise.all(
    sessionIds.map((id, i) =>
      chat(id, `Remember this code word for our conversation: ${CODES[i]}. Just acknowledge it, don't take an order yet.`),
    ),
  );

  // Turn 2: ask each session, in parallel, to repeat its own code word back.
  const replies = await Promise.all(sessionIds.map((id) => chat(id, "What was the code word I just gave you?")));

  const distinctSessions = new Set(sessionIds).size === sessionIds.length;

  let noCrossTalk = true;
  replies.forEach((r, i) => {
    const upper = r.reply.toUpperCase();
    const hasOwnCode = upper.includes(CODES[i]!);
    const hasOtherCode = CODES.some((c, j) => j !== i && upper.includes(c));
    const pass = hasOwnCode && !hasOtherCode;
    if (!pass) noCrossTalk = false;
    console.log(`${pass ? "✅" : "❌"} session ${i} (${CODES[i]}) — reply="${r.reply}"`);
  });

  console.log(`\ndistinct sessions: ${distinctSessions ? "✅" : "❌"} (${sessionIds.length} unique ids)`);
  console.log(`zero cross-talk: ${noCrossTalk ? "✅" : "❌"}`);

  if (!distinctSessions || !noCrossTalk) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
