import { Redis } from "ioredis";
import { config } from "../config.js";

export interface CartLine {
  menuItemId: string;
  name: string;
  quantity: number;
  modifierIds: string[];
  note?: string;
}

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface Session {
  tenantId: string;
  history: HistoryTurn[]; // capped at last 30
  cart: CartLine[];
  orderSubmitted: boolean; // GUARD LAYER 1 feeds the prompt
  orderId?: string;
  orderTotalCents?: number;
  upsellOffered: boolean;
  escalated: boolean;
  startedAt: number;
}

const SESSION_TTL_SECONDS = 900;
const MAX_HISTORY = 30;

function sessionKey(id: string): string {
  return `session:${id}`;
}

function resumeKey(tenantId: string, callerNumber: string): string {
  return `resume:${tenantId}:${callerNumber}`;
}

interface SessionBackend {
  get(id: string): Promise<Session | null>;
  set(id: string, session: Session): Promise<void>;
  del(id: string): Promise<void>;
  setResume(tenantId: string, callerNumber: string, sessionId: string): Promise<void>;
  getResume(tenantId: string, callerNumber: string): Promise<string | null>;
}

class RedisBackend implements SessionBackend {
  constructor(private redis: Redis) {}

  async get(id: string): Promise<Session | null> {
    const raw = await this.redis.get(sessionKey(id));
    return raw ? (JSON.parse(raw) as Session) : null;
  }

  async set(id: string, session: Session): Promise<void> {
    await this.redis.set(sessionKey(id), JSON.stringify(session), "EX", SESSION_TTL_SECONDS);
  }

  async del(id: string): Promise<void> {
    await this.redis.del(sessionKey(id));
  }

  async setResume(tenantId: string, callerNumber: string, sessionId: string): Promise<void> {
    await this.redis.set(resumeKey(tenantId, callerNumber), sessionId, "EX", SESSION_TTL_SECONDS);
  }

  async getResume(tenantId: string, callerNumber: string): Promise<string | null> {
    return this.redis.get(resumeKey(tenantId, callerNumber));
  }
}

class InMemoryBackend implements SessionBackend {
  private sessions = new Map<string, { session: Session; expiresAt: number }>();
  private resumes = new Map<string, { sessionId: string; expiresAt: number }>();

  async get(id: string): Promise<Session | null> {
    const entry = this.sessions.get(id);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.sessions.delete(id);
      return null;
    }
    return entry.session;
  }

  async set(id: string, session: Session): Promise<void> {
    this.sessions.set(id, { session, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });
  }

  async del(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  async setResume(tenantId: string, callerNumber: string, sessionId: string): Promise<void> {
    this.resumes.set(resumeKey(tenantId, callerNumber), {
      sessionId,
      expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000,
    });
  }

  async getResume(tenantId: string, callerNumber: string): Promise<string | null> {
    const key = resumeKey(tenantId, callerNumber);
    const entry = this.resumes.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.resumes.delete(key);
      return null;
    }
    return entry.sessionId;
  }
}

let backend: SessionBackend;
let redisClient: Redis | null = null;

if (config.REDIS_URL) {
  redisClient = new Redis(config.REDIS_URL);
  backend = new RedisBackend(redisClient);
} else {
  console.warn(
    "[session/store] REDIS_URL not set — using in-memory session store (dev only, not multi-instance safe).",
  );
  backend = new InMemoryBackend();
}

export function getRedisClient(): Redis | null {
  return redisClient;
}

export async function getSession(id: string): Promise<Session | null> {
  return backend.get(id);
}

export async function createSession(id: string, tenantId: string): Promise<Session> {
  const session: Session = {
    tenantId,
    history: [],
    cart: [],
    orderSubmitted: false,
    upsellOffered: false,
    escalated: false,
    startedAt: Date.now(),
  };
  await backend.set(id, session);
  return session;
}

export async function saveSession(id: string, session: Session): Promise<void> {
  if (session.history.length > MAX_HISTORY) {
    session.history = session.history.slice(-MAX_HISTORY);
  }
  await backend.set(id, session);
}

export async function deleteSession(id: string): Promise<void> {
  await backend.del(id);
}

export async function setResumeSession(tenantId: string, callerNumber: string, sessionId: string): Promise<void> {
  await backend.setResume(tenantId, callerNumber, sessionId);
}

export async function getResumeSessionId(tenantId: string, callerNumber: string): Promise<string | null> {
  return backend.getResume(tenantId, callerNumber);
}
