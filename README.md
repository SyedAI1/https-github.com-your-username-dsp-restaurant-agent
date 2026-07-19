# DSP Restaurant Agent

A production multi-tenant AI restaurant order-taking system. A customer calls a restaurant's
phone number; Claude answers, takes a full pickup order in natural conversation, makes one
upsell, reads the order back, and on explicit confirmation submits it — then SMSes the
restaurant and the customer. One codebase serves many tenants; every table is scoped by
`tenantId` and cross-tenant joins are impossible via compound foreign keys.

See [SPEC.md](SPEC.md) for the full system specification.

## Stack

Node.js 20+, TypeScript (strict, ESM), Fastify + `@fastify/websocket`, PostgreSQL via Prisma,
Redis via `ioredis` (in-memory fallback in dev), `@anthropic-ai/sdk` (model `claude-sonnet-4-6`),
Zod, Vitest, Twilio (SMS + ConversationRelay voice).

## Local development

1. **Install prerequisites**: Node.js 20+, PostgreSQL, and (optionally) Redis. Without
   `REDIS_URL` set, sessions fall back to an in-memory store — fine for local dev, not safe
   for multiple instances.
2. **Configure environment**: copy `.env.example` to `.env` and fill in `DATABASE_URL`,
   `ANTHROPIC_API_KEY`, and (for SMS/voice) `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN`.
3. **Install dependencies**: `npm install`
4. **Run the migration**: `npx prisma migrate dev`
5. **Seed the demo tenant** (Tony's Pizza & Grill, 25 items, 2 out of stock): `npm run seed`
6. **Start the dev server**: `npm run dev` — serves `/health`, `/chat`, `/voice/incoming`,
   `/voice/relay` on `PORT` (default 3000).

## Scripts

| Command | What it does |
|---|---|
| `npm test` | Vitest unit tests (matcher, pricing, hours) |
| `npm run score-table` | Matcher eyeball table across 15 phrases |
| `npm run test:live` | 10 live-API integration conversations (needs a funded `ANTHROPIC_API_KEY`) |
| `npm run test:suite` | DSP 25-Order Test Suite against `POST /chat` (`CHAT_URL` env-selectable); ship bar ≥23/25 |
| `npm run test:isolation` | Cross-tenant isolation proof (seeds Casa Maria Tacos alongside Tony's) |
| `npm run test:concurrency` | 5 simultaneous `/chat` conversations, asserts zero cross-talk |
| `npm run cost-report` | Avg tokens + estimated $/completed call; ship bar <$0.35/call |
| `npm run add-tenant -- <file.json>` | Onboard a new tenant from a JSON file (see `examples/casa-maria.json`) |

## Deploying to Railway

1. Create a new Railway project, attach the **Postgres** and **Redis** plugins.
2. Deploy this repo (Railway will build via the included `Dockerfile` / `railway.json`).
   The container runs `npx prisma migrate deploy` before starting the server on every deploy.
3. Set environment variables on the Railway service: `DATABASE_URL` and `REDIS_URL` are
   provided automatically by the plugins; set `ANTHROPIC_API_KEY`, `TWILIO_ACCOUNT_SID`,
   `TWILIO_AUTH_TOKEN`, and `PUBLIC_HOST` (your Railway domain, no scheme, e.g.
   `dsp-agent.up.railway.app`).
4. Seed the demo tenant against the deployed database: `railway run npm run seed`.
5. In the **Twilio Console**, open the phone number you want to use → **Voice webhook** →
   set to `https://{PUBLIC_HOST}/voice/incoming` (HTTP POST). Make sure `tenant.twilioNumber`
   in the database matches that number exactly (E.164 format), or the call will be rejected.
6. Onboard any additional tenants with `railway run npm run add-tenant -- examples/casa-maria.json`
   (or your own tenant JSON file), each with its own Twilio number.

**Rule: the first real phone call must happen against the deployed Railway URL, never a
local tunnel.** A previous demo died on an ngrok 408 mid-call — ConversationRelay needs a
stable, low-latency websocket endpoint that only a real deployment reliably provides.

## Launch checklist

- `GET /health` returns `{ok: true, db: true, redis: true}` on the deployed URL.
- A real call completes an order end-to-end.
- Both the restaurant SMS and the customer confirmation SMS arrive.
- An interruption mid-reply is handled cleanly (no silence-timer false trigger).
- A silence timeout escalates through "Are you still there?" → offer to connect → goodbye.
- Hanging up and calling back within 15 minutes resumes the in-progress cart.
- `npm run test:suite` scores ≥23/25 against the deployed URL (`CHAT_URL=https://{PUBLIC_HOST}/chat`).

## Scope (v1)

Pickup only, pay at pickup, English only, no POS integration (order delivery is SMS to the
restaurant), no dashboard (tenants onboarded via `add-tenant`), no delivery/reservations/loyalty.
