import { describe, expect, it } from "vitest";
import { isOpen, type TenantHours } from "../src/tenant/hours.js";

const tonys: TenantHours = { timezone: "America/New_York", openHour: 11, closeHour: 22 };

describe("isOpen", () => {
  it("is open during business hours", () => {
    const noon = new Date("2026-07-17T16:00:00.000Z"); // 12:00 ET (UTC-4 in July)
    expect(isOpen(tonys, noon)).toBe(true);
  });

  it("is closed before opening", () => {
    const earlyMorning = new Date("2026-07-17T09:00:00.000Z"); // 05:00 ET
    expect(isOpen(tonys, earlyMorning)).toBe(false);
  });

  it("is closed after closing", () => {
    const lateNight = new Date("2026-07-18T03:00:00.000Z"); // 23:00 ET
    expect(isOpen(tonys, lateNight)).toBe(false);
  });

  it("supports overnight windows (close < open)", () => {
    const overnight: TenantHours = { timezone: "America/New_York", openHour: 18, closeHour: 2 };
    const at1am = new Date("2026-07-18T05:00:00.000Z"); // 01:00 ET
    const at10am = new Date("2026-07-17T14:00:00.000Z"); // 10:00 ET
    expect(isOpen(overnight, at1am)).toBe(true);
    expect(isOpen(overnight, at10am)).toBe(false);
  });
});
