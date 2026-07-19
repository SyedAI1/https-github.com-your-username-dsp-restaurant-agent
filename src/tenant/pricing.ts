export interface PricingModifier {
  id: string;
  name: string;
  priceDeltaCents: number;
}

export interface PricingMenuItem {
  id: string;
  name: string;
  basePriceCents: number;
  modifiers: PricingModifier[];
}

export type MenuMap = Map<string, PricingMenuItem>;

export interface OrderItemInput {
  menuItemId: string;
  quantity: number;
  modifierIds: string[];
  note?: string;
}

export interface PricedLineModifier {
  modifierId: string;
  name: string;
  priceDeltaCents: number;
}

export interface PricedLine {
  menuItemId: string;
  name: string;
  quantity: number;
  modifiers: PricedLineModifier[];
  note?: string;
  unitCents: number;
  lineCents: number;
}

export interface PricedOrder {
  lines: PricedLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export function priceOrder(items: OrderItemInput[], menuMap: MenuMap, taxRateBps: number): PricedOrder {
  const lines: PricedLine[] = items.map((item) => {
    const menuItem = menuMap.get(item.menuItemId);
    if (!menuItem) {
      throw new Error(`Unknown item: ${item.menuItemId}`);
    }

    const modifiers: PricedLineModifier[] = item.modifierIds.map((modifierId) => {
      const modifier = menuItem.modifiers.find((m) => m.id === modifierId);
      if (!modifier) {
        throw new Error(`Modifier ${modifierId} does not belong to item ${menuItem.name}`);
      }
      return { modifierId: modifier.id, name: modifier.name, priceDeltaCents: modifier.priceDeltaCents };
    });

    const unitCents = menuItem.basePriceCents + modifiers.reduce((sum, m) => sum + m.priceDeltaCents, 0);
    if (unitCents < 0) {
      throw new Error(`Negative unit price for item ${menuItem.name}`);
    }

    const lineCents = unitCents * item.quantity;

    return {
      menuItemId: menuItem.id,
      name: menuItem.name,
      quantity: item.quantity,
      modifiers,
      note: item.note,
      unitCents,
      lineCents,
    };
  });

  const subtotalCents = lines.reduce((sum, line) => sum + line.lineCents, 0);
  const taxCents = Math.round((subtotalCents * taxRateBps) / 10000);
  const totalCents = subtotalCents + taxCents;

  return { lines, subtotalCents, taxCents, totalCents };
}

export function fmt(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = [
  "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];

function numberToWords(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) {
    const tens = TENS[Math.floor(n / 10)]!;
    const rem = n % 10;
    return rem === 0 ? tens : `${tens} ${ONES[rem]}`;
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    const rem = n % 100;
    const head = `${ONES[hundreds]} hundred`;
    return rem === 0 ? head : `${head} ${numberToWords(rem)}`;
  }
  const thousands = Math.floor(n / 1000);
  const rem = n % 1000;
  const head = `${numberToWords(thousands)} thousand`;
  return rem === 0 ? head : `${head} ${numberToWords(rem)}`;
}

/** Spoken form for voice, e.g. 1250 -> "twelve fifty", 1200 -> "twelve dollars". */
export function spokenPrice(cents: number): string {
  const dollars = Math.floor(Math.abs(cents) / 100);
  const remainder = Math.abs(cents) % 100;

  if (remainder === 0) {
    return `${numberToWords(dollars)} dollar${dollars === 1 ? "" : "s"}`;
  }
  if (remainder < 10) {
    return `${numberToWords(dollars)} oh ${numberToWords(remainder)}`;
  }
  return `${numberToWords(dollars)} ${numberToWords(remainder)}`;
}
