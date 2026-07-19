import twilio from "twilio";
import { config } from "./config.js";
import { fmt, type PricedLine } from "./tenant/pricing.js";

const client =
  config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN
    ? twilio(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN)
    : null;

export interface OrderSmsInput {
  tenantName: string;
  tenantTwilioNumber: string;
  fallbackSmsNumber: string | null;
  customerPhone: string | null;
  pickupName: string | null;
  shortId: string;
  lines: PricedLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  pickupEtaMinutes: number;
  scheduledForReopen: boolean;
}

function buildRestaurantMessage(input: OrderSmsInput): string {
  const itemLines = input.lines.map((line) => {
    const parts: string[] = [];
    if (line.modifiers.length) parts.push(line.modifiers.map((m) => m.name).join(", "));
    if (line.note) parts.push(line.note);
    const suffix = parts.length ? ` (${parts.join(", ")})` : "";
    return `${line.quantity}x ${line.name}${suffix}`;
  });

  const header = `🍕 NEW PICKUP ORDER #${input.shortId} — ${input.pickupName ?? "Customer"}`;
  const totals = `Subtotal ${fmt(input.subtotalCents)}  Tax ${fmt(input.taxCents)}  TOTAL ${fmt(input.totalCents)}`;
  const footer = input.scheduledForReopen
    ? `⏰ SCHEDULED FOR REOPEN\nPickup ~${input.pickupEtaMinutes} min after reopen. Pay at pickup.`
    : `Pickup ~${input.pickupEtaMinutes} min. Pay at pickup.`;

  return [header, ...itemLines, totals, footer].join("\n");
}

async function sendWithRetry(to: string, from: string, body: string, orderId: string): Promise<void> {
  if (!client) {
    console.info(`[sms] Twilio not configured — skipping SMS to ${to} for order ${orderId}`);
    return;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await client.messages.create({ to, from, body });
      return;
    } catch (err) {
      if (attempt === 1) {
        console.error(`[sms] failed to send to ${to} for order ${orderId}`, err);
      }
    }
  }
}

export async function sendOrderSms(input: OrderSmsInput): Promise<void> {
  const restaurantMessage = buildRestaurantMessage(input);
  const tasks: Promise<void>[] = [];

  if (input.fallbackSmsNumber) {
    tasks.push(sendWithRetry(input.fallbackSmsNumber, input.tenantTwilioNumber, restaurantMessage, input.shortId));
  }
  if (input.customerPhone) {
    const customerMessage = `${input.tenantName}: order confirmed, total ${fmt(input.totalCents)}, ready in ~${input.pickupEtaMinutes} min. Order #${input.shortId}.`;
    tasks.push(sendWithRetry(input.customerPhone, input.tenantTwilioNumber, customerMessage, input.shortId));
  }

  await Promise.allSettled(tasks);
}
