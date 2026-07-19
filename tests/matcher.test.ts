import { describe, expect, it } from "vitest";
import { matchMenuItem, type MatchableItem } from "../src/agent/matcher.js";

const TONYS_ITEMS: MatchableItem[] = [
  { id: "pepperoni", name: "Pepperoni Pizza" },
  { id: "margherita", name: "Margherita Pizza" },
  { id: "meat-lovers", name: "Meat Lovers Pizza" },
  { id: "veggie", name: "Veggie Pizza" },
  { id: "bbq-chicken", name: "BBQ Chicken Pizza" },
  { id: "hawaiian", name: "Hawaiian Pizza" },
  { id: "cheese", name: "Cheese Pizza" },
  { id: "buffalo-chicken", name: "Buffalo Chicken Pizza" },
  { id: "italian-sub", name: "Italian Sub" },
  { id: "meatball-sub", name: "Meatball Sub" },
  { id: "chicken-parm-sub", name: "Chicken Parm Sub" },
  { id: "philly-sub", name: "Philly Cheesesteak Sub" },
  { id: "veggie-sub", name: "Veggie Sub" },
  { id: "caesar-salad", name: "Caesar Salad" },
  { id: "garden-salad", name: "Garden Salad" },
  { id: "greek-salad", name: "Greek Salad" },
  { id: "garlic-knots", name: "Garlic Knots" },
  { id: "mozzarella-sticks", name: "Mozzarella Sticks" },
  { id: "fries", name: "French Fries" },
  { id: "wings", name: "Chicken Wings 10pc" },
  { id: "soda", name: "Fountain Soda" },
  { id: "water", name: "Bottled Water" },
  { id: "iced-tea", name: "Iced Tea" },
  { id: "cannoli", name: "Cannoli" },
  { id: "tiramisu", name: "Tiramisu" },
];

describe("matchMenuItem — hard acceptance tests", () => {
  it("pepperoni pizza — near-exact, score >= 95, status match", () => {
    const result = matchMenuItem("pepperoni pizza", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.score!).toBeGreaterThanOrEqual(95);
    expect(result.item!.name).toBe("Pepperoni Pizza");
  });

  it("large pepperoni pizza — score >= 90, detectedSize=large", () => {
    const result = matchMenuItem("large pepperoni pizza", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.score!).toBeGreaterThanOrEqual(90);
    expect(result.item!.name).toBe("Pepperoni Pizza");
    expect(result.detectedSize).toBe("large");
  });

  it("peproni pizza — typo, score >= 80", () => {
    const result = matchMenuItem("peproni pizza", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.score!).toBeGreaterThanOrEqual(80);
    expect(result.item!.name).toBe("Pepperoni Pizza");
  });

  it('a large peperoni pie please — matches Pepperoni Pizza, size large', () => {
    const result = matchMenuItem("a large peperoni pie please", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.item!.name).toBe("Pepperoni Pizza");
    expect(result.detectedSize).toBe("large");
  });

  it("meat lovers — score >= 85", () => {
    const result = matchMenuItem("meat lovers", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.score!).toBeGreaterThanOrEqual(85);
    expect(result.item!.name).toBe("Meat Lovers Pizza");
  });

  it("no onions large veggie pizza — matches Veggie Pizza, negations=[onions], size=large", () => {
    const result = matchMenuItem("no onions large veggie pizza", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.item!.name).toBe("Veggie Pizza");
    expect(result.detectedNegations).toContain("onions");
    expect(result.detectedSize).toBe("large");
  });

  it('"pizza" alone — NOT a single confident match', () => {
    const result = matchMenuItem("pizza", TONYS_ITEMS);
    expect(["ambiguous", "candidates"]).toContain(result.status);
  });

  it("chicken parm — matches Chicken Parm Sub >= 70", () => {
    const result = matchMenuItem("chicken parm", TONYS_ITEMS);
    expect(result.status).toBe("match");
    expect(result.score!).toBeGreaterThanOrEqual(70);
    expect(result.item!.name).toBe("Chicken Parm Sub");
  });

  it.each(["sushi", "pad thai", "big mac"])("%s — not_found (< 45)", (phrase) => {
    const result = matchMenuItem(phrase, TONYS_ITEMS);
    expect(result.status).toBe("not_found");
  });
});
