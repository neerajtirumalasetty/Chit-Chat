# Architecture — in plain words

What actually runs behind this app, why each piece exists, and how to explain it
when someone asks. Read this before an interview; every claim here is true of the
code in this repo.

---

## The big picture

```
Browser (React + Zustand)
   │
   ├── REST (axios + JWT) ──────────► Express API ──────► MongoDB Atlas
   │                                     │                   (messages, users,
   └── WebSocket (Socket.io) ───────────┤                    conversations)
                                        │
                                        ├──► Redis (optional)
                                        │      · presence counters + TTL
                                        │      · Socket.io adapter (multi-instance)
                                        │      · BullMQ queue for notifications
                                        │
                                        └──► Cloudinary (media files)
```

One Node.js process serves both REST and WebSocket. Everything it needs is
MongoDB; Redis is **optional** and unlocks the scaling features (below). The app
runs fully in both modes — see "Two modes" further down.

---

## Life of one message (end to end)

1. **User hits send.** The frontend generates a `clientId` (a random UUID),
   shows the message instantly as "optimistic" (grey, pending), and POSTs it
   with that `clientId`.
2. **Server checks idempotency first.** If a message with this
   `(conversation, clientId)` already exists, it returns the original — nothing
   is created twice, no files re-uploaded, no duplicate socket events.
3. **Message is stored** in MongoDB. A unique index on
   `{conversation, clientId}` is the final safety net: if two retries race,
   exactly one write wins and the loser gets the winner's message back.
4. **One atomic DB write** updates the conversation's `lastMessage` for
   everyone and increments `unreadCount` for every participant *except the
   sender* (a Mongoose `$inc` with `arrayFilters` — one query, no race).
5. **Socket emit:** the full message is pushed to the conversation room, so
   every open tab sees it instantly.
6. **Notifications fan out** — one job per recipient (group messages notify
   every member except the sender). With Redis this is a queue push; without
   it, it runs inline. Either way the send never waits on it, and a
   notification failure can never fail the message.
7. **Recipient's tab** receives `message:new`, appends it to the store
   (deduped by `_id`, replacing the matching optimistic message), bumps the
   sidebar preview, and ticks the unread badge if that chat isn't open.
8. **If the recipient was offline**, nothing is lost: on reconnect their tab
   calls the REST history endpoint with an `after=<last message id>` cursor
   and pulls everything that arrived while they were away.

---

## The four features worth talking about

### 1. Idempotent sends (`clientId`)

**Problem:** networks lie. A request times out — but did the server store it?
If the client retries blindly, the message appears twice.

**Solution:** every send carries a client-generated UUID (`clientId`). The
server checks for an existing `(conversation, clientId)` message *before*
uploading media, and a **unique index** makes double-writes impossible even
under a race. A retry gets the original message back with `200 deduplicated:
true`.

**Why it's defensible:** this is exactly how payment APIs (Stripe) do it.
The unique index is the database enforcing the rule, not app code hoping.

**Where:** `messageController.js` (sendMessage / forwardMessage), the index in
`models/Message.js`, `clientId` generated in `ChatWindow.jsx`.

**Interview line:** *"Each message carries a client-generated ID. The server
checks for it before doing any work, and a unique index guarantees that even
two racing retries can't both create a message. Retries are safe by
construction."*

### 2. Presence with a TTL (Redis, with in-memory fallback)

**Problem:** an in-memory "who's online" map dies with the process and can't
be shared between instances. Worse: if a user's laptop closes without a
clean disconnect, they stay "online" forever.

**Solution:** presence is a Redis counter per user —
`INCR presence:{userId}` on socket connect, `DECR` on disconnect — with a
**300-second expiry refreshed by a 60-second client heartbeat** (`presence:ping`).
A crashed tab stops pinging, the key expires, and the user correctly flips to
offline *on their own*. Because the state lives in Redis, every server
instance sees the same presence.

**Fallback:** with no `REDIS_URL`, the same code keeps a process-local Map.
The app never fails to boot because Redis is missing or down.

**Where:** `services/presenceService.js`, `sockets/chatSocket.js`,
the heartbeat in `useSocketListeners.js`.

**Interview line:** *"Presence is a Redis key with a TTL that the client
refreshes with a heartbeat. Clean disconnects remove it immediately; unclean
ones expire in five minutes. No stale 'online' dots."*

### 3. Offline sync (`after` cursor)

**Problem:** WebSocket only delivers while you're connected. Messages sent
while your tab was closed would be silently missed by the UI.

**Solution:** the history endpoint already supported `before=<messageId>`
(cursor pagination — "give me messages older than this"). The same idea runs
backwards: `after=<messageId>` returns everything *newer*, oldest first.
On socket **reconnect** (not first connect), the client pages forward from
the last message it holds until caught up. The store dedupes by `_id`, so
messages that also arrived via socket are harmless.

**Why it's defensible:** it reuses the cursor concept you already had — no
new infrastructure, just the same index doing the opposite job. And it's
testable with plain curl.

**Where:** `messageController.js` (getMessages `after` branch),
`chatStore.syncMissedMessages`, reconnect hook in `useSocketListeners.js`.

**Interview line:** *"Pagination cursors work in both directions. On
reconnect the client asks for everything after the last message it saw and
replays it into the store — idempotent writes mean overlaps are harmless."*

### 4. Background jobs (BullMQ) for notifications

**Problem:** sending a message shouldn't wait on "write a notification row,
check mute settings, push a socket event" — especially in a group of 100,
where that work multiplies. And if one recipient's write fails, the sender's
message shouldn't fail.

**Solution:** with Redis, "notify user X" becomes a **job on a queue**. A
worker (in the same process) processes jobs with concurrency 5 and automatic
retries (3 attempts, exponential backoff). A nightly cron job deletes read
notifications older than 30 days so the collection doesn't grow forever.
Without Redis, the *identical* work runs inline — callers can't tell the
difference, and `notifyUser` never throws.

**Why it's defensible:** queues decouple "fast path" (store + emit) from
"slow path" (fan-out). Retries are free. The fallback proves the queue is an
optimization, not a dependency.

**Where:** `services/notificationService.js`, wired in `server.js`.

**Interview line:** *"Notification fan-out is a BullMQ job with retries and a
nightly cleanup cron. The send path never blocks on it, and with no Redis it
degrades to inline execution — same behavior, no queue."*

### The enabler: Socket.io Redis adapter

With `REDIS_URL` set, `sockets/index.js` attaches
`@socket.io/redis-adapter`. Socket events are published to Redis and consumed
by **every** instance, so a message sent to a user connected to server #2
reaches them even though the HTTP request hit server #1. That's what makes
"run two instances behind a load balancer" a config change, not a rewrite.

---

## Two modes, one codebase

| | No `REDIS_URL` (fallback) | With `REDIS_URL` |
|---|---|---|
| Presence | in-memory Map (per instance) | Redis counters + TTL |
| Socket events | single instance only | Redis adapter → any instance |
| Notifications | inline, in the request | BullMQ queue + retries |
| Unread counts | MongoDB (same) | MongoDB (same) |
| Idempotency | MongoDB unique index (same) | same |
| Offline sync | REST cursor (same) | same |

The health endpoint reports which mode you're in:
`GET /api/health` → `{ db, redis, jobs: "queue" | "inline", instance, uptimeSeconds }`.
It always returns 200 while the process is alive — a sleeping free-tier Atlas
cluster must not cause a restart loop.

---

## Already-good pieces (no new work, still worth mentioning)

- **Refresh-token rotation:** access token 15 min; refresh token 7 days in an
  httpOnly cookie, stored **hashed** (SHA-256), max 5 devices, rotated on
  every use. A DB leak doesn't hand out usable tokens.
- **Cursor pagination:** `before=<id>` instead of `skip(N)` — constant-speed
  history scrolling at any depth.
- **Soft deletes:** delete-for-me hides per user; delete-for-everyone flags
  the document. Nothing is physically removed, so receipts stay consistent.
- **Graceful shutdown:** SIGTERM → stop accepting connections → close worker,
  Redis, MongoDB → exit (10s force-exit guard). Redeploys don't corrupt
  in-flight writes.
- **Listen-first startup:** the server opens its port immediately and retries
  the DB in the background, so health checks pass during Atlas cold starts.

---

## What I deliberately did NOT build (and why)

Saying "I chose not to, because…" scores better than half-building something
you can't defend:

- **End-to-end encryption** — real E2EE needs key exchange, device trust, and
  key recovery UX. Without all of it, it's theater.
- **Sharding / Kafka / microservices** — this app's scale is "one team's
  chats". MongoDB + one Node process + Redis covers it; the adapter and queue
  are the honest first steps toward more, not the last.
- **Web Push notifications** — needs VAPID keys and service-worker plumbing;
  in-app bell + socket notifications cover the demo.
- **Distributed transactions / outbox** — the one place atomicity matters
  (unread counter) is a single `$inc` with `arrayFilters`, which MongoDB
  already makes atomic.

---

## Interview quick-fire

**"How do you prevent duplicate messages?"**
Client-generated `clientId` per send + server-side check before any work +
unique index as the guarantee. Retries return the original.

**"How does presence survive a crash?"**
TTL + heartbeat. Redis keys expire 5 minutes after the last ping; a dead tab
stops pinging.

**"What happens when the socket drops?"**
Socket.io auto-reconnects; on reconnect the client refreshes conversations and
pages forward with the `after` cursor to catch up on missed messages.

**"How do you scale to multiple instances?"**
Redis adapter for sockets, Redis presence, queue for jobs — all already
wired; scaling is adding instances + a load balancer. `INSTANCE_ID` shows in
health so you can verify traffic spreads.

**"What's the hardest bug you hit?"**
(Real one from this build:) the optimistic-message reconcile compared the
server echo by `_id`, but the send response didn't carry `clientId` through —
every send double-rendered until the client ID was actually transmitted.
Idempotency work exposed it. *(Verify before quoting — see git history.)*

**"How do you know it works?"**
Two scripts: `npm run smoke` (18 end-to-end assertions against a real server
+ throwaway MongoDB: dedup, unread, notifications, live socket, sync) and
`npm run loadtest` (latency percentiles + duplicate count under simulated
flaky networks). Latest local run: REST p95 22ms, socket delivery p95 13ms,
0 duplicates across 95 sends with 15 forced retries.