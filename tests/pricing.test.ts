import { describe, expect, it } from "vitest";
import { priceOrder, fmt, spokenPrice, type MenuMap, type PricingMenuItem } from "../src/tenant/pricing.js";

function makeMenu(items: PricingMenuItem[]): MenuMap {
  return new Map(items.map((item) => [item.id, item]));
}

const pepperoniPizza: PricingMenuItem = {
  id: "pepperoni",
  name: "Pepperoni Pizza",
  basePriceCents: 1299,
  modifiers: [
    { id: "size-small", name: "Small", priceDeltaCents: 0 },
    { id: "size-medium", name: "Medium", priceDeltaCents: 300 },
    { id: "size-large", name: "Large", priceDeltaCents: 500 },
    { id: "top-cheese", name: "Extra Cheese", priceDeltaCents: 200 },
    { id: "top-mushroom", name: "Mushrooms", priceDeltaCents: 150 },
    { id: "top-onion", name: "Onions", priceDeltaCents: 150 },
  ],
};

const veggiePizza: PricingMenuItem = {
  id: "veggie",
  name: "Veggie Pizza",
  basePriceCents: 1299,
  modifiers: [{ id: "veggie-size-large", name: "Large", priceDeltaCents: 500 }],
};

const soda: PricingMenuItem = {
  id: "soda",
  name: "Fountain Soda",
  basePriceCents: 249,
  modifiers: [{ id: "soda-coke", name: "Coke", priceDeltaCents: 0 }],
};

describe("priceOrder", () => {
  it("prices a base item with no modifiers", () => {
    const result = priceOrder([{ menuItemId: "soda", quantity: 1, modifierIds: [] }], makeMenu([soda]), 825);
    expect(result.subtotalCents).toBe(249);
  });

  it("applies a size delta", () => {
    const result = priceOrder(
      [{ menuItemId: "pepperoni", quantity: 1, modifierIds: ["size-large"] }],
      makeMenu([pepperoniPizza]),
      825,
    );
    expect(result.lines[0]!.unitCents).toBe(1299 + 500);
  });

  it("applies multiple toppings", () => {
    const result = priceOrder(
      [{ menuItemId: "pepperoni", quantity: 1, modifierIds: ["top-cheese", "top-mushroom", "top-onion"] }],
      makeMenu([pepperoniPizza]),
      825,
    );
    expect(result.lines[0]!.unitCents).toBe(1299 + 200 + 150 + 150);
  });

  it("multiplies unit price by quantity with modifiers", () => {
    const result = priceOrder(
      [{ menuItemId: "pepperoni", quantity: 3, modifierIds: ["size-large"] }],
      makeMenu([pepperoniPizza]),
      825,
    );
    expect(result.lines[0]!.lineCents).toBe((1299 + 500) * 3);
  });

  it("sums subtotal across multiple lines", () => {
    const result = priceOrder(
      [
        { menuItemId: "pepperoni", quantity: 1, modifierIds: ["size-large"] },
        { menuItemId: "soda", quantity: 2, modifierIds: ["soda-coke"] },
      ],
      makeMenu([pepperoniPizza, soda]),
      825,
    );
    expect(result.subtotalCents).toBe(1299 + 500 + 249 * 2);
  });

  it("computes tax as round(subtotal * bps / 10000)", () => {
    const result = priceOrder([{ menuItemId: "soda", quantity: 1, modifierIds: [] }], makeMenu([soda]), 825);
    expect(result.taxCents).toBe(Math.round(249 * 825 / 10000));
  });

  it("handles the $10.01 @ 825bps tax rounding edge case", () => {
    const oddItem: PricingMenuItem = { id: "odd", name: "Odd Item", basePriceCents: 1001, modifiers: [] };
    const result = priceOrder([{ menuItemId: "odd", quantity: 1, modifierIds: [] }], makeMenu([oddItem]), 825);
    expect(result.taxCents).toBe(83);
    expect(result.totalCents).toBe(1001 + 83);
  });

  it("computes total as subtotal + tax", () => {
    const result = priceOrder(
      [{ menuItemId: "pepperoni", quantity: 1, modifierIds: [] }],
      makeMenu([pepperoniPizza]),
      825,
    );
    expect(result.totalCents).toBe(result.subtotalCents + result.taxCents);
  });

  it("carries a note as metadata only, never priced", () => {
    const result = priceOrder(
      [{ menuItemId: "pepperoni", quantity: 1, modifierIds: [], note: "no onions on half" }],
      makeMenu([pepperoniPizza]),
      825,
    );
    expect(result.lines[0]!.note).toBe("no onions on half");
    expect(result.lines[0]!.unitCents).toBe(1299);
  });

  it("throws on an unknown item id", () => {
    expect(() =>
      priceOrder([{ menuItemId: "does-not-exist", quantity: 1, modifierIds: [] }], makeMenu([pepperoniPizza]), 825),
    ).toThrow();
  });

  it("throws when a modifier does not belong to the item (cross-item)", () => {
    expect(() =>
      priceOrder(
        [{ menuItemId: "pepperoni", quantity: 1, modifierIds: ["veggie-size-large"] }],
        makeMenu([pepperoniPizza, veggiePizza]),
        825,
      ),
    ).toThrow();
  });

  it("throws on an invalid/unknown modifier id", () => {
    expect(() =>
      priceOrder(
        [{ menuItemId: "pepperoni", quantity: 1, modifierIds: ["not-a-real-modifier"] }],
        makeMenu([pepperoniPizza]),
        825,
      ),
    ).toThrow();
  });
});

describe("fmt", () => {
  it("formats cents as dollars", () => {
    expect(fmt(1250)).toBe("$12.50");
    expect(fmt(100)).toBe("$1.00");
  });
});

describe("spokenPrice", () => {
  it("speaks whole dollars", () => {
    expect(spokenPrice(1200)).toBe("twelve dollars");
  });

  it("speaks dollars and cents", () => {
    expect(spokenPrice(1250)).toBe("twelve fifty");
  });
});
