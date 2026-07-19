import type { Redis } from "ioredis";

const MAX_CONCURRENT_SESSIONS = 20;
const MAX_CALLS_PER_MINUTE = 60;
const SESSION_TTL_SECONDS = 900;

/** Sliding-window presence check via a sorted set keyed by session activity timestamp. */
export async function checkConcurrency(tenantId: string, sessionId: string, redis: Redis): Promise<boolean> {
  const key = `active-sessions:${tenantId}`;
  const now = Date.now();
  await redis.zremrangebyscore(key, 0, now - SESSION_TTL_SECONDS * 1000);
  await redis.zadd(key, now, sessionId);
  await redis.expire(key, SESSION_TTL_SECONDS);
  const count = await redis.zcard(key);
  return count <= MAX_CONCURRENT_SESSIONS;
}

/** Fixed one-minute window counter per tenant. */
export async function checkRateLimit(tenantId: string, redis: Redis): Promise<boolean> {
  const windowKey = `ratelimit:${tenantId}:${Math.floor(Date.now() / 60000)}`;
  const count = await redis.incr(windowKey);
  if (count === 1) {
    await redis.expire(windowKey, 60);
  }
  return count <= MAX_CALLS_PER_MINUTE;
}
