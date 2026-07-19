export interface TenantHours {
  timezone: string;
  openHour: number;
  closeHour: number;
}

function localHour(timezone: string, now: Date): number {
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    hour12: false,
  }).format(now);
  // Intl can format midnight as "24"; normalize to 0.
  return Number(formatted) % 24;
}

export function isOpen(tenant: TenantHours, now: Date = new Date()): boolean {
  const h = localHour(tenant.timezone, now);
  const { openHour, closeHour } = tenant;

  if (closeHour < openHour) {
    // Overnight window, e.g. open 18, close 2 -> open iff h >= 18 or h < 2.
    return h >= openHour || h < closeHour;
  }
  return h >= openHour && h < closeHour;
}
