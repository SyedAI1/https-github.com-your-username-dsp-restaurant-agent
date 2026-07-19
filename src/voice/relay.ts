import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/client.js";
import { runTurn } from "../agent/brain.js";
import { getSession, createSession, setResumeSession, getResumeSessionId } from "../session/store.js";
import { logger } from "../logger.js";

const SILENCE_TIMEOUT_MS = 8000;

interface RelayInboundMessage {
  type: string;
  callSid?: string;
  from?: string;
  to?: string;
  voicePrompt?: string;
  description?: string;
}

async function markLastReplyInterrupted(callSid: string): Promise<void> {
  const log = await prisma.callLog.findUnique({ where: { callSid } });
  if (!log) return;
  const transcript = Array.isArray(log.transcriptJson) ? [...(log.transcriptJson as Array<Record<string, unknown>>)] : [];
  const last = transcript[transcript.length - 1];
  if (last && last["role"] === "assistant") {
    transcript[transcript.length - 1] = { ...last, interrupted: true };
    await prisma.callLog.update({
      where: { callSid },
      data: { transcriptJson: transcript as unknown as Prisma.InputJsonValue },
    });
  }
}

export function registerVoiceRelay(fastify: FastifyInstance): void {
  fastify.get("/voice/relay", { websocket: true }, (socket: WebSocket) => {
    let callSid: string | null = null;
    let tenantId: string | null = null;
    let callerNumber: string | undefined;
    let silenceTimer: NodeJS.Timeout | null = null;
    let silenceStrikes = 0;

    function clearSilenceTimer(): void {
      if (silenceTimer) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
      }
    }

    function sendText(token: string, last = true): void {
      socket.send(JSON.stringify({ type: "text", token, last }));
    }

    // Arm the 8s silence timer only after the estimated TTS playback duration elapses,
    // so it never fires while the agent is still speaking.
    function armSilenceTimer(replyLength: number): void {
      clearSilenceTimer();
      const estimatedTtsMs = Math.max(2000, (replyLength / 14) * 1000);
      silenceTimer = setTimeout(onSilence, estimatedTtsMs + SILENCE_TIMEOUT_MS);
    }

    function onSilence(): void {
      silenceStrikes += 1;
      if (silenceStrikes === 1) {
        sendText("Are you still there?");
        armSilenceTimer("Are you still there?".length);
      } else if (silenceStrikes === 2) {
        sendText("Would you like me to connect you with someone?");
        armSilenceTimer("Would you like me to connect you with someone?".length);
      } else {
        sendText("Okay, goodbye!");
        socket.close();
      }
    }

    socket.on("message", (raw: Buffer) => {
      void (async () => {
        let msg: RelayInboundMessage;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }

        if (msg.type === "setup" && msg.callSid) {
          callSid = msg.callSid;
          callerNumber = msg.from;

          const tenant = msg.to ? await prisma.tenant.findUnique({ where: { twilioNumber: msg.to } }) : null;
          if (!tenant) {
            sendText("Sorry, this number isn't set up. Goodbye.");
            socket.close();
            return;
          }
          tenantId = tenant.id;

          await prisma.callLog.upsert({
            where: { callSid },
            update: {},
            create: { tenantId: tenant.id, callSid, callerNumber },
          });

          if (!(await getSession(callSid))) {
            await createSession(callSid, tenant.id);
          }

          // Resume-cart: same caller+tenant called back within the session TTL window.
          if (callerNumber) {
            const resumeSessionId = await getResumeSessionId(tenant.id, callerNumber);
            if (resumeSessionId && resumeSessionId !== callSid) {
              const priorSession = await getSession(resumeSessionId);
              if (priorSession && priorSession.cart.length > 0 && !priorSession.orderSubmitted) {
                const itemNames = priorSession.cart.map((c) => c.name).join(", ");
                sendText(`Welcome back — you had ${itemNames} in your order, want to pick up where we left off?`);
              }
            }
            await setResumeSession(tenant.id, callerNumber, callSid);
          }
          return;
        }

        if (msg.type === "prompt" && msg.voicePrompt) {
          clearSilenceTimer();
          silenceStrikes = 0;
          if (!callSid || !tenantId) return;

          const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
          if (!tenant) return;

          const result = await runTurn(callSid, tenant, msg.voicePrompt, { voiceMode: true, isRealCall: true });
          sendText(result.reply, true);
          armSilenceTimer(result.reply.length);
          return;
        }

        if (msg.type === "interrupt") {
          clearSilenceTimer();
          if (callSid) await markLastReplyInterrupted(callSid);
          return;
        }

        if (msg.type === "error") {
          logger.error({ callSid, description: msg.description }, "voice relay error");
          sendText("Sorry, could you say that again?");
          return;
        }
      })();
    });

    socket.on("close", () => {
      void (async () => {
        clearSilenceTimer();
        if (!callSid) return;
        const session = await getSession(callSid);
        const durationSec = session ? Math.round((Date.now() - session.startedAt) / 1000) : 0;
        const outcome = session?.orderSubmitted ? "completed" : session?.escalated ? "escalated" : "abandoned";
        await prisma.callLog.updateMany({ where: { callSid }, data: { outcome, durationSec } });
      })();
    });
  });
}
