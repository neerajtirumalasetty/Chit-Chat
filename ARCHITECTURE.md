# Architecture

What actually runs behind this app, why each piece exists, and where it lives
in the code. Every claim here is true of the code in this repo.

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

## The four core features

### 1. Idempotent sends (`clientId`)

**Problem:** networks lie. A request times out — but did the server store it?
If the client retries blindly, the message appears twice.

**Solution:** every send carries a client-generated UUID (`clientId`). The
server checks for an existing `(conversation, clientId)` message *before*
uploading media, and a **unique index** makes double-writes impossible even
under a race. A retry gets the original message back with `200 deduplicated:
true`.

**Where:** `messageController.js` (sendMessage / forwardMessage), the index in
`models/Message.js`, `clientId` generated in `ChatWindow.jsx`.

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

### 3. Offline sync (`after` cursor)

**Problem:** WebSocket only delivers while you're connected. Messages sent
while your tab was closed would be silently missed by the UI.

**Solution:** the history endpoint already supported `before=<messageId>`
(cursor pagination — "give me messages older than this"). The same idea runs
backwards: `after=<messageId>` returns everything *newer*, oldest first.
On socket **reconnect** (not first connect), the client pages forward from
the last message it holds until caught up. The store dedupes by `_id`, so
messages that also arrived via socket are harmless.

**Where:** `messageController.js` (getMessages `after` branch),
`chatStore.syncMissedMessages`, reconnect hook in `useSocketListeners.js`.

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

**Where:** `services/notificationService.js`, wired in `server.js`.

### Socket.io Redis adapter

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

## Other pieces already in place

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

