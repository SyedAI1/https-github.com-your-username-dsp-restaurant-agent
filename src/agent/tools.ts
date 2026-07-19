import type Anthropic from "@anthropic-ai/sdk";
import { Prisma, type Tenant } from "@prisma/client";
import { prisma } from "../db/client.js";
import { matchMenuItem } from "./matcher.js";
import { priceOrder, fmt, type MenuMap } from "../tenant/pricing.js";
import { isOpen } from "../tenant/hours.js";
import { submitOrderSchema } from "../schema/order.js";
import { sendOrderSms } from "../sms.js";
import { saveSession, type Session } from "../session/store.js";
import type { TenantMenu, MenuItemFull } from "../tenant/menu.js";

export interface ToolContext {
  tenant: Tenant;
  menu: TenantMenu;
  session: Session;
  sessionId: string;
}

export const TOOL_DEFINITIONS: Anthropic.Tool[] = [
  {
    name: "check_menu_item",
    description:
      "Look up a menu item the caller mentioned by name. Always call this before confirming any item — never guess prices, ids, or availability.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'The caller\'s raw description of the item, e.g. "large pepperoni pizza no onions".',
        },
      },
      required: ["query"],
    },
  },
  {
    name: "submit_order",
    description:
      "Submit the final, customer-confirmed order for pricing and creation. Only call this after reading the full order back and receiving an explicit yes.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              menuItemId: { type: "string" },
              quantity: { type: "integer", minimum: 1, maximum: 20 },
              modifierIds: { type: "array", items: { type: "string" } },
              note: { type: "string" },
            },
            required: ["menuItemId", "quantity", "modifierIds"],
          },
        },
        pickupName: { type: "string" },
        customerPhone: { type: "string" },
      },
      required: ["items", "pickupName"],
    },
  },
  {
    name: "escalate",
    description:
      "Hand the call off to a human. Use for repeated failures on the same item, complaints, refunds, catering/allergy questions you can't answer, or an explicit request for a person.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        stage: { type: "string", enum: ["pre_order", "mid_order"] },
      },
      required: ["reason", "stage"],
    },
  },
];

async function handleCheckMenuItem(ctx: ToolContext, args: unknown): Promise<unknown> {
  const query = typeof (args as { query?: unknown })?.query === "string" ? (args as { query: string }).query : "";
  if (!query) {
    return { status: "not_found", instruction: "say we don't have it; mention closest category" };
  }

  const matchable = ctx.menu.items.map((i) => ({ id: i.id, name: i.name }));
  const result = matchMenuItem(query, matchable);

  if (result.status === "match") {
    const full = ctx.menu.items.find((i) => i.id === result.item!.id)!;

    if (!full.available) {
      return {
        status: "out_of_stock",
        item: { menuItemId: full.id, name: full.name },
        suggest: full.altSuggestion,
      };
    }

    // Best-effort cart tracking for the mid-call resume UX (Part 7). submit_order
    // remains the sole source of truth for pricing regardless of what's tracked here.
    ctx.session.cart.push({
      menuItemId: full.id,
      name: full.name,
      quantity: 1,
      modifierIds: [],
      note: result.detectedNegations.length ? `no ${result.detectedNegations.join(", ")}` : undefined,
    });

    return {
      status: "match",
      item: {
        menuItemId: full.id,
        name: full.name,
        basePrice: fmt(full.basePriceCents),
        modifiers: full.modifiers.map((m) => ({ modifierId: m.id, name: m.name, delta: fmt(m.priceDeltaCents) })),
      },
      detectedSize: result.detectedSize,
      detectedNegations: result.detectedNegations,
      instruction: "apply detectedSize if it matches a size modifier; add negations as a note",
    };
  }

  if (result.status === "ambiguous" || result.status === "candidates") {
    return {
      status: "clarify",
      candidates: (result.candidates ?? []).map((c) => c.name),
      instruction: "ask which one — do not guess",
    };
  }

  return { status: "not_found", instruction: "say we don't have it; mention closest category" };
}

async function handleSubmitOrder(ctx: ToolContext, rawArgs: unknown): Promise<unknown> {
  // GUARD LAYER 1 (prompt) + GUARD LAYER 2 (handler): refuse before touching the DB.
  if (ctx.session.orderSubmitted) {
    return {
      status: "already_submitted",
      orderId: ctx.session.orderId,
      total: fmt(ctx.session.orderTotalCents ?? 0),
      instruction: "it's already in — briefly confirm, give pickup time, do NOT re-confirm or apologize at length",
    };
  }

  const parsed = submitOrderSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return { status: "invalid", errors: parsed.error.flatten().fieldErrors };
  }
  const input = parsed.data;

  const itemsById = new Map<string, MenuItemFull>(ctx.menu.items.map((i) => [i.id, i]));
  const unavailable = input.items
    .map((line) => itemsById.get(line.menuItemId))
    .filter((item): item is MenuItemFull => !!item && !item.available);
  if (unavailable.length > 0) {
    return {
      status: "invalid",
      errors: { availability: unavailable.map((i) => `${i.name} is out of stock`) },
    };
  }

  const menuMap: MenuMap = new Map(
    ctx.menu.items.map((i) => [i.id, { id: i.id, name: i.name, basePriceCents: i.basePriceCents, modifiers: i.modifiers }]),
  );

  let priced;
  try {
    priced = priceOrder(input.items, menuMap, ctx.tenant.taxRateBps);
  } catch (err) {
    return { status: "invalid", errors: { pricing: [(err as Error).message] } };
  }

  const open = isOpen(ctx.tenant);

  try {
    const order = await prisma.order.create({
      data: {
        tenantId: ctx.tenant.id,
        callSid: ctx.sessionId,
        itemsJson: priced.lines as unknown as Prisma.InputJsonValue,
        subtotalCents: priced.subtotalCents,
        taxCents: priced.taxCents,
        totalCents: priced.totalCents,
        customerPhone: input.customerPhone,
        pickupName: input.pickupName,
        pickupEtaMinutes: 20,
        scheduledForReopen: !open,
      },
    });

    ctx.session.orderSubmitted = true;
    ctx.session.orderId = order.id;
    ctx.session.orderTotalCents = order.totalCents;
    // GUARD LAYER 1's prompt state must survive a crash right after this — persist now.
    await saveSession(ctx.sessionId, ctx.session);

    void sendOrderSms({
      tenantName: ctx.tenant.name,
      tenantTwilioNumber: ctx.tenant.twilioNumber,
      fallbackSmsNumber: ctx.tenant.fallbackSmsNumber,
      customerPhone: input.customerPhone ?? null,
      pickupName: input.pickupName,
      shortId: order.id.slice(-6).toUpperCase(),
      lines: priced.lines,
      subtotalCents: priced.subtotalCents,
      taxCents: priced.taxCents,
      totalCents: priced.totalCents,
      pickupEtaMinutes: order.pickupEtaMinutes,
      scheduledForReopen: order.scheduledForReopen,
    }).catch((err) => console.error(`[sms] order ${order.id} failed`, err));

    return {
      status: "submitted",
      orderId: order.id,
      subtotal: fmt(priced.subtotalCents),
      tax: fmt(priced.taxCents),
      total: fmt(priced.totalCents),
      pickupEtaMinutes: order.pickupEtaMinutes,
      scheduledForReopen: order.scheduledForReopen,
      instruction: "thank by name, state total + ~20 min pickup, wrap up; NEVER ask to place the order again",
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      // GUARD LAYER 3: DB unique (tenantId, callSid) caught a race — someone already submitted.
      const existing = await prisma.order.findUnique({
        where: { tenantId_callSid: { tenantId: ctx.tenant.id, callSid: ctx.sessionId } },
      });
      ctx.session.orderSubmitted = true;
      if (existing) {
        ctx.session.orderId = existing.id;
        ctx.session.orderTotalCents = existing.totalCents;
      }
      await saveSession(ctx.sessionId, ctx.session);
      return {
        status: "already_submitted",
        orderId: existing?.id,
        total: fmt(existing?.totalCents ?? 0),
        instruction: "it's already in — briefly confirm, give pickup time, do NOT re-confirm or apologize at length",
      };
    }
    throw err;
  }
}

async function handleEscalate(ctx: ToolContext, args: unknown): Promise<unknown> {
  const stage = (args as { stage?: string })?.stage === "mid_order" ? "mid_order" : "pre_order";

  ctx.session.escalated = true;
  await prisma.callLog.updateMany({ where: { callSid: ctx.sessionId }, data: { outcome: "escalated" } });

  return {
    status: "escalated",
    instruction:
      stage === "mid_order"
        ? "your order so far is saved, someone will pick up / call back shortly"
        : "connecting you now",
  };
}

export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<unknown> {
  switch (name) {
    case "check_menu_item":
      return handleCheckMenuItem(ctx, input);
    case "submit_order":
      return handleSubmitOrder(ctx, input);
    case "escalate":
      return handleEscalate(ctx, input);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
