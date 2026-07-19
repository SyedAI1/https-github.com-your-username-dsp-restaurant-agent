import Anthropic from "@anthropic-ai/sdk";
import { Prisma, type Tenant } from "@prisma/client";
import { config } from "../config.js";
import { logger } from "../logger.js";
import { prisma } from "../db/client.js";
import { getSession, createSession, saveSession } from "../session/store.js";
import { loadMenu } from "../tenant/menu.js";
import { isOpen } from "../tenant/hours.js";
import { buildSystemPrompt } from "./prompt.js";
import { TOOL_DEFINITIONS, executeTool, type ToolContext } from "./tools.js";

const anthropic = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });

const MAX_TOOL_ROUNDTRIPS = 5;
const APOLOGY_REPLY =
  "Sorry, I'm having trouble connecting right now — let me get someone to help you.";

// Best-effort detection of an upsell offer in the agent's own reply, so session.upsellOffered
// (declared in Session) is actually maintained and can be fed back into the prompt as state —
// the same pattern used for GUARD LAYER 1's orderSubmitted, but soft (UX guidance, not a
// financial/duplicate-order safety guard).
const UPSELL_OFFER_PATTERN =
  /\b(want to add|would you like (a|some|to add)|can i (also )?get you|how about (a|some)|add (a|some) (drink|soda|side)|throw in (a|some))\b/i;

export interface TurnOptions {
  voiceMode?: boolean;
  isRealCall?: boolean;
}

export interface TurnResult {
  reply: string;
  latencyMs: number;
  usage: { inputTokens: number; outputTokens: number };
}

export async function runTurn(
  sessionId: string,
  tenant: Tenant,
  userText: string,
  opts: TurnOptions = {},
): Promise<TurnResult> {
  const start = Date.now();

  let session = await getSession(sessionId);
  if (!session) {
    session = await createSession(sessionId, tenant.id);
  }
  session.history.push({ role: "user", content: userText });

  const menu = await loadMenu(tenant.id);
  const ctx: ToolContext = { tenant, menu, session, sessionId };

  const systemPrompt = buildSystemPrompt(tenant, menu, {
    voiceMode: opts.voiceMode ?? false,
    orderSubmitted: session.orderSubmitted,
    orderId: session.orderId,
    orderTotalCents: session.orderTotalCents,
    upsellOffered: session.upsellOffered,
    isOpenNow: isOpen(tenant),
  });

  const messages: Anthropic.MessageParam[] = session.history.map((h) => ({
    role: h.role,
    content: h.content,
  }));

  let inputTokens = 0;
  let outputTokens = 0;
  let finalText: string;
  const toolsUsed: string[] = [];

  try {
    finalText = await converse(messages, systemPrompt, ctx, (usage) => {
      inputTokens += usage.input_tokens;
      outputTokens += usage.output_tokens;
    }, toolsUsed);
  } catch (err) {
    logger.error({ sessionId, err }, "Anthropic call failed");
    finalText = APOLOGY_REPLY;
    await executeTool(
      "escalate",
      { reason: "anthropic_api_error", stage: session.orderSubmitted ? "mid_order" : "pre_order" },
      ctx,
    );
  }

  if (!session.upsellOffered && UPSELL_OFFER_PATTERN.test(finalText)) {
    session.upsellOffered = true;
  }

  session.history.push({ role: "assistant", content: finalText });
  await saveSession(sessionId, ctx.session);

  const latencyMs = Date.now() - start;

  if (opts.isRealCall) {
    await appendCallLog(sessionId, userText, finalText, latencyMs, inputTokens, outputTokens);
  }

  logger.info(
    { sessionId, tenantId: tenant.id, tools: toolsUsed, latencyMs, inTok: inputTokens, outTok: outputTokens },
    "agent turn",
  );

  return { reply: finalText, latencyMs, usage: { inputTokens, outputTokens } };
}

async function converse(
  messages: Anthropic.MessageParam[],
  systemPrompt: string,
  ctx: ToolContext,
  onUsage: (usage: Anthropic.Usage) => void,
  toolsUsed: string[],
): Promise<string> {
  for (let round = 0; round < MAX_TOOL_ROUNDTRIPS; round++) {
    const response = await callAnthropicWithRetry({
      model: config.MODEL,
      max_tokens: 1024,
      system: systemPrompt,
      tools: TOOL_DEFINITIONS,
      messages,
    });
    onUsage(response.usage);

    const toolUseBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );

    if (toolUseBlocks.length === 0) {
      return textOf(response.content);
    }

    messages.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of toolUseBlocks) {
      toolsUsed.push(block.name);
      let result: unknown;
      try {
        result = await executeTool(block.name, block.input, ctx);
      } catch (err) {
        result = { status: "error", message: (err as Error).message };
      }
      toolResults.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) });
    }
    messages.push({ role: "user", content: toolResults });

    if (round === MAX_TOOL_ROUNDTRIPS - 1) {
      const forced = await callAnthropicWithRetry({
        model: config.MODEL,
        max_tokens: 1024,
        system: systemPrompt,
        messages,
      });
      onUsage(forced.usage);
      return textOf(forced.content);
    }
  }
  return "";
}

function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join(" ")
    .trim();
}

async function callAnthropicWithRetry(
  params: Anthropic.MessageCreateParamsNonStreaming,
  attempt = 0,
): Promise<Anthropic.Message> {
  try {
    return await anthropic.messages.create(params);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if ((status === 429 || status === 529) && attempt < 2) {
      const delay = attempt === 0 ? 500 : 2000;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return callAnthropicWithRetry(params, attempt + 1);
    }
    throw err;
  }
}

async function appendCallLog(
  callSid: string,
  userText: string,
  replyText: string,
  latencyMs: number,
  inTok: number,
  outTok: number,
): Promise<void> {
  const existing = await prisma.callLog.findUnique({ where: { callSid } });
  if (!existing) return;

  const transcript = Array.isArray(existing.transcriptJson) ? [...(existing.transcriptJson as unknown[])] : [];
  transcript.push({ role: "user", content: userText }, { role: "assistant", content: replyText });

  const turns = transcript.length / 2;
  const newAvgLatency = Math.round((existing.latencyMsAvg * (turns - 1) + latencyMs) / turns);

  await prisma.callLog.update({
    where: { callSid },
    data: {
      transcriptJson: transcript as unknown as Prisma.InputJsonValue,
      latencyMsAvg: newAvgLatency,
      inputTokens: { increment: inTok },
      outputTokens: { increment: outTok },
    },
  });
}
