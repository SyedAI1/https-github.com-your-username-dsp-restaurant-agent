import Fastify from "fastify";
import fastifyWebsocket from "@fastify/websocket";
import fastifyFormbody from "@fastify/formbody";
import { z } from "zod";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { prisma } from "./db/client.js";
import { getRedisClient } from "./session/store.js";
import { checkConcurrency, checkRateLimit } from "./rateLimit.js";
import { runTurn } from "./agent/brain.js";
import { buildIncomingTwiml, buildRejectTwiml } from "./voice/twiml.js";
import { registerVoiceRelay } from "./voice/relay.js";

const fastify = Fastify({ logger: true });

await fastify.register(fastifyWebsocket);
await fastify.register(fastifyFormbody);

fastify.get("/health", async (_request, reply) => {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch (err) {
    logger.error({ err }, "health check: db unreachable");
  }

  const redisClient = getRedisClient();
  let redis = true;
  if (redisClient) {
    try {
      await redisClient.ping();
      redis = true;
    } catch (err) {
      logger.error({ err }, "health check: redis unreachable");
      redis = false;
    }
  }

  const ok = db && redis;
  reply.code(ok ? 200 : 503).send({ ok, db, redis });
});

const chatBodySchema = z.object({
  sessionId: z.string().min(1),
  tenantSlug: z.string().min(1),
  message: z.string().min(1),
});

fastify.post("/chat", async (request, reply) => {
  const parsed = chatBodySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "invalid_request", details: parsed.error.flatten() });
  }
  const { sessionId, tenantSlug, message } = parsed.data;

  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) {
    return reply.code(404).send({ error: "tenant_not_found" });
  }

  const redisClient = getRedisClient();
  if (redisClient) {
    const [withinRate, withinConcurrency] = await Promise.all([
      checkRateLimit(tenant.id, redisClient),
      checkConcurrency(tenant.id, sessionId, redisClient),
    ]);
    if (!withinRate) return reply.code(429).send({ error: "rate_limited" });
    if (!withinConcurrency) return reply.code(429).send({ error: "too_many_concurrent_sessions" });
  }

  const result = await runTurn(sessionId, tenant, message, { voiceMode: false, isRealCall: false });
  return reply.send(result);
});

fastify.post("/voice/incoming", async (request, reply) => {
  const body = request.body as Record<string, string>;
  const to = body?.To;
  const from = body?.From;
  const callSid = body?.CallSid;

  const tenant = to ? await prisma.tenant.findUnique({ where: { twilioNumber: to } }) : null;
  if (!tenant) {
    reply.type("text/xml").send(buildRejectTwiml());
    return;
  }

  if (callSid) {
    await prisma.callLog.upsert({
      where: { callSid },
      update: {},
      create: { tenantId: tenant.id, callSid, callerNumber: from },
    });
  }

  reply.type("text/xml").send(buildIncomingTwiml(config.PUBLIC_HOST ?? "localhost:3000", tenant.greeting));
});

registerVoiceRelay(fastify);

async function shutdown(): Promise<void> {
  logger.info("shutting down");
  await fastify.close();
  await prisma.$disconnect();
  const redisClient = getRedisClient();
  if (redisClient) redisClient.disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());

fastify
  .listen({ port: config.PORT, host: "0.0.0.0" })
  .then(() => logger.info(`listening on port ${config.PORT}`))
  .catch((err) => {
    logger.error({ err }, "failed to start server");
    process.exit(1);
  });
