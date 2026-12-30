# ChitChat

A production-grade, real-time chat application built with the MERN stack + Socket.io.
Built in phases for personal learning — architecture, design decisions, and trade-offs are documented throughout.

**New to this project?** Start with [ARCHITECTURE.md](./ARCHITECTURE.md) — a plain-English walkthrough of every moving part, written to be explainable in an interview.

---

## Screenshots

<table>
  <tr>
    <td><img src="/screenshots/login_ss.png" width="450"></td>
    <td><img src="/screenshots/signup_ss.png" width="450"></td>
  </tr>
  <tr>
    <td><img src="/screenshots/chat_ss.png" width="450"></td>
    <td><img src="/screenshots/settings_ss.png" width="450"></td>
  </tr>
</table>

---

## Features

**Messaging**
- One-to-one and group chats
- Real-time delivery via Socket.io
- **Idempotent sends** — client-generated `clientId` + unique index; retries never duplicate a message
- **Offline sync** — on reconnect the client pages forward with an `after` cursor and replays missed messages
- Typing indicators, online/offline presence (Redis TTL + heartbeat, in-memory fallback)
- **Unread badges** per conversation (server-side counters, live in the sidebar)
- **In-app notifications** — bell menu with live socket updates, mark-read, mark-all-read
- Read receipts and delivery acknowledgements
- Message reactions (emoji)
- Reply-to, forward, edit, pin, star messages
- Delete for me / delete for everyone
- Infinite scroll (cursor-based pagination)
- Full-text message search
- Media attachments (images, video, audio, documents, voice notes) via Cloudinary

**Reliability & scale**
- **Background jobs** — notification fan-out + nightly cleanup on BullMQ (retries, exponential backoff); runs inline when Redis is absent
- **Horizontal-scale ready** — Socket.io Redis adapter shares events across instances; presence in Redis; `INSTANCE_ID` visible in health
- **Degraded-mode friendly** — no Redis, no crash: the app boots and runs in single-instance fallback mode
- **Listen-first startup** — port opens immediately, DB connects/retries in background; health check never fails during Atlas cold starts
- **Graceful shutdown** — SIGTERM drains HTTP, closes worker/Redis/Mongo before exit
- Automated verification: `npm run smoke` (18 end-to-end assertions) and `npm run loadtest` (latency percentiles + duplicate count)

**Auth**
- Register, login, logout
- **Google sign-in** — verified ID tokens via Google Identity Services; first login creates the account, existing emails link automatically
- JWT access tokens (15 min) + refresh tokens (7 days, httpOnly cookie)
- Refresh token rotation with multi-session support (up to 5 devices)
- Persistent login across page reloads without localStorage
- Change password (invalidates all existing sessions)

**Groups**
- Create group, add/remove members
- Admin permissions (promote/demote)
- Group avatar, name, description
- Invite link (with regeneration)
- Leave group

**User**
- Profile (name, bio, avatar)
- Block/unblock users
- Mute, archive, pin conversations
- Dark/light mode (follows OS preference, persisted to localStorage)

**Calls** (signaling ready, browser UI stubbed)
- WebRTC voice and video call signaling via Socket.io

---

## Architecture

```
Browser (React)
     │
     ├─── REST (Axios + JWT)    ──► Express  ──► MongoDB
     │                                │
     └─── WebSocket (Socket.io) ──────┘
```

### Backend (MVC)

```
backend/
├── config/
│   ├── db.js               # MongoDB Atlas connection (retry loop, never exits)
│   ├── redis.js            # Optional Redis: presence, adapter, queue connection
│   └── cloudinary.js       # Cloudinary SDK init
├── controllers/
│   ├── authController.js
│   ├── userController.js
│   ├── conversationController.js
│   ├── messageController.js
│   ├── groupController.js
│   └── notificationController.js
├── middleware/
│   ├── authMiddleware.js    # JWT protect + optionalAuth
│   ├── errorMiddleware.js   # notFound + centralized errorHandler
│   ├── validateMiddleware.js
│   ├── uploadMiddleware.js  # Multer (memory storage → Cloudinary)
│   └── rateLimitMiddleware.js
├── models/
│   ├── User.js
│   ├── Conversation.js     # handles both 1-to-1 and groups; per-user settings + unreadCount
│   ├── Message.js          # clientId + unique {conversation, clientId} index
│   └── Notification.js
├── routes/
│   ├── authRoutes.js
│   ├── userRoutes.js
│   ├── conversationRoutes.js
│   ├── messageRoutes.js
│   ├── groupRoutes.js
│   └── notificationRoutes.js
├── scripts/
│   ├── smoke.js            # end-to-end assertions against a real server
│   └── loadtest.js         # latency percentiles + duplicate detection
├── services/
│   ├── cloudinaryService.js
│   ├── presenceService.js  # Redis counters + TTL, in-memory fallback
│   └── notificationService.js  # BullMQ queue/worker + inline fallback
├── sockets/
│   ├── index.js            # initSocket() + getIO() + Redis adapter wiring
│   ├── socketAuth.js       # JWT auth on WS handshake
│   ├── chatSocket.js       # presence, rooms, typing, receipts, presence:ping
│   └── callSocket.js       # WebRTC signaling relay
└── utils/
    ├── asyncHandler.js
    └── tokenUtils.js
```

### Frontend

```
frontend/src/
├── components/
│   ├── auth/
│   │   └── ProtectedRoute.jsx
│   ├── chat/
│   │   ├── Sidebar.jsx
│   │   ├── ChatHeader.jsx
│   │   ├── MessageBubble.jsx
│   │   ├── MessageInput.jsx
│   │   ├── TypingIndicator.jsx
│   │   ├── EmojiPicker.jsx
│   │   ├── NewChatModal.jsx
│   │   └── NotificationsMenu.jsx
│   └── common/
│       ├── Avatar.jsx
│       ├── Button.jsx
│       ├── Input.jsx
│       └── Skeletons.jsx
├── constants/config.js
├── hooks/useSocketListeners.js
├── layouts/ChatLayout.jsx
├── pages/
│   ├── LoginPage.jsx
│   ├── RegisterPage.jsx
│   ├── ChatWindow.jsx
│   ├── EmptyState.jsx
│   └── SettingsPage.jsx
├── services/
│   ├── api.js              # Axios + auto-refresh interceptor
│   ├── socket.js           # Socket.io client singleton
│   ├── authService.js
│   ├── userService.js
│   ├── conversationService.js
│   ├── messageService.js
│   ├── groupService.js
│   └── notificationService.js
├── store/
│   ├── authStore.js        # Zustand
│   ├── chatStore.js        # Zustand
│   └── themeStore.js       # Zustand
└── utils/
    ├── dateUtils.js
    └── avatarUtils.js
```

---

## Database Schema

### User
| Field | Type | Notes |
|---|---|---|
| fullName | String | 2–50 chars |
| username | String | unique, 3–30 chars |
| email | String | unique |
| googleId | String | sparse unique; set when linked to Google sign-in |
| password | String | bcrypt hashed, never returned |
| profilePic | String | Cloudinary URL |
| bio | String | max 160 chars |
| status | "online" \| "offline" | |
| lastSeen | Date | |
| refreshTokens | [String] | hashed, max 5 |
| blockedUsers | [ObjectId → User] | |

### Conversation
| Field | Type | Notes |
|---|---|---|
| isGroup | Boolean | false for 1-to-1 |
| participants | [ObjectId → User] | |
| groupName | String | group only |
| groupDescription | String | group only |
| groupAvatar | String | group only |
| admins | [ObjectId → User] | group only |
| createdBy | ObjectId → User | group only |
| inviteCode | String | group only, sparse unique |
| lastMessage | ObjectId → Message | |
| lastMessageAt | Date | indexed for sidebar sort |
| userSettings | [{user, mutedUntil, isArchived, isPinned, unreadCount}] | per-user settings + unread badge, embedded |

### Message
| Field | Type | Notes |
|---|---|---|
| conversation | ObjectId → Conversation | |
| sender | ObjectId → User | |
| clientId | String | client-generated UUID; **unique per conversation** (idempotent sends) |
| text | String | max 5000 chars |
| media | [{url, publicId, type, fileName, fileSize, duration}] | |
| replyTo | ObjectId → Message | |
| forwardedFrom | {message, originalSender} | |
| reactions | [{user, emoji}] | |
| deliveredTo | [{user, at}] | per-recipient |
| readBy | [{user, at}] | per-recipient |
| isEdited | Boolean | |
| editHistory | [{text, editedAt}] | |
| deletedFor | [ObjectId → User] | delete-for-me |
| isDeletedForEveryone | Boolean | delete-for-everyone |
| isPinned | Boolean | |
| isStarredBy | [ObjectId → User] | |

### Notification
| Field | Type | Notes |
|---|---|---|
| recipient | ObjectId → User | |
| sender | ObjectId → User | |
| type | "message" \| "mention" \| "group_invite" \| "group_add" \| "call_missed" | |
| conversation | ObjectId → Conversation | |
| message | ObjectId → Message | |
| text | String | short preview |
| isRead | Boolean | |

---

## API Reference

All routes require `Authorization: Bearer <accessToken>` except auth endpoints.

### Auth `POST /api/auth/*`
| Method | Route | Auth | Description |
|---|---|---|---|
| POST | `/register` | No | Create account |
| POST | `/login` | No | Login |
| POST | `/google` | No | Login/register with a Google ID token |
| POST | `/refresh` | Cookie | Rotate refresh token |
| POST | `/logout` | Yes | Logout current session |
| GET | `/me` | Yes | Get current user |
| PUT | `/profile` | Yes | Update name/bio |
| PUT | `/profile-pic` | Yes | Update avatar URL |
| PUT | `/change-password` | Yes | Change password, invalidate all sessions |

### Users `GET|POST /api/users/*`
| Method | Route | Description |
|---|---|---|
| GET | `/search?q=` | Search users |
| GET | `/:id` | Get user profile |
| GET | `/blocked` | Get blocked users |
| POST | `/:id/block` | Block user |
| POST | `/:id/unblock` | Unblock user |

### Chats `* /api/chats/*`
| Method | Route | Description |
|---|---|---|
| POST | `/` | Create or get 1-to-1 conversation |
| GET | `/` | List my conversations |
| GET | `/:id` | Get conversation |
| PUT | `/:id/settings` | Mute / archive / pin |
| GET | `/:id/media` | Media gallery |

### Messages `* /api/messages/*`
| Method | Route | Description |
|---|---|---|
| POST | `/` | Send message (multipart, requires `clientId`) |
| POST | `/forward` | Forward message |
| GET | `/:conversationId?before=&after=&limit=` | Paginated history (`before` = older, `after` = newer/offline sync) |
| GET | `/:conversationId/search?q=` | Full-text search |
| PUT | `/:conversationId/read` | Bulk mark-as-read |
| PUT | `/:id` | Edit message |
| DELETE | `/:id?mode=me\|everyone` | Delete message |
| POST | `/:id/react` | React with emoji |
| PUT | `/:id/pin` | Toggle pin |
| PUT | `/:id/star` | Toggle star |

### Groups `* /api/groups/*`
| Method | Route | Description |
|---|---|---|
| POST | `/` | Create group |
| GET | `/join/:inviteCode` | Join via invite link |
| PUT | `/:id` | Update group info (admin) |
| POST | `/:id/members` | Add members (admin) |
| DELETE | `/:id/members/:userId` | Remove member or self-leave |
| PUT | `/:id/admins/:userId` | Promote to admin |
| DELETE | `/:id/admins/:userId` | Demote admin |
| POST | `/:id/invite-link/regenerate` | Rotate invite code (admin) |

### Notifications `* /api/notifications/*`
| Method | Route | Description |
|---|---|---|
| GET | `/` | Get notifications + unread count |
| PUT | `/read-all` | Mark all read |
| PUT | `/:id/read` | Mark one read |

---

## Socket Events

### Client → Server (emitting)

| Event | Payload | Description |
|---|---|---|
| `typing:start` | `{ conversationId }` | Started typing |
| `typing:stop` | `{ conversationId }` | Stopped typing |
| `presence:ping` | — | Heartbeat: slides the Redis presence TTL forward (every 60s) |
| `message:read` | `{ conversationId, messageId }` | Message became visible |
| `message:delivered` | `{ conversationId, messageId }` | Message received on device |
| `conversation:join` | `{ conversationId }` | Join a new room mid-session |
| `conversation:leave` | `{ conversationId }` | Leave a room mid-session |
| `call:initiate` | `{ toUserId, offer, callType, conversationId }` | Start a call |
| `call:answer` | `{ toUserId, answer }` | Accept a call |
| `call:reject` | `{ toUserId }` | Reject a call |
| `call:ice-candidate` | `{ toUserId, candidate }` | ICE candidate exchange |
| `call:end` | `{ toUserId }` | Hang up |

### Server → Client (listening)

| Event | Payload | Description |
|---|---|---|
| `message:new` | Full message object | New message in a conversation |
| `message:edited` | Full message object | Message was edited |
| `message:deleted` | `{ messageId, mode, deletedBy }` | Message was deleted |
| `message:reaction` | `{ messageId, reactions }` | Reaction added/removed/changed |
| `message:read` | `{ conversationId, messageId, userId, at }` | Recipient read a message |
| `message:delivered` | `{ conversationId, messageId, userId }` | Recipient received a message |
| `presence:online` | `{ userId }` | User came online |
| `presence:offline` | `{ userId, lastSeen }` | User went offline |
| `notification:new` | Notification object | In-app notification (fan-out on message send / group add) |
| `typing:start` | `{ conversationId, userId }` | Someone is typing |
| `typing:stop` | `{ conversationId, userId }` | Someone stopped typing |
| `group:added` | `{ conversation }` | You were added to a group |
| `group:removed` | `{ conversationId }` | You were removed from a group |
| `group:members-added` | `{ newIds, conversation }` | Members were added |
| `group:member-removed` | `{ userId, removedBy }` | A member was removed |
| `call:incoming` | `{ fromUserId, offer, callType, conversationId }` | Incoming call |
| `call:answered` | `{ fromUserId, answer }` | Call accepted |
| `call:rejected` | `{ fromUserId }` | Call rejected |
| `call:ice-candidate` | `{ fromUserId, candidate }` | ICE candidate |
| `call:ended` | `{ fromUserId }` | Call ended |
| `call:unavailable` | `{ toUserId }` | Target user offline |

---

## Local Setup

**Requirements:** Node.js 18+, MongoDB (local or Atlas), Cloudinary account

```bash
# 1. Clone
git clone https://github.com/neerajtirumalasetty/Chit-Chat
cd chat-app

# 2. Backend
cd backend
cp .env.example .env        # fill in real values
npm install
npm run dev                 # starts on :5000
# REDIS_URL is optional — without it the app runs in single-instance
# fallback mode (in-memory presence, inline notifications). With it:
# Redis presence + TTL, Socket.io adapter, BullMQ notification queue.

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env        # VITE_API_URL + VITE_SOCKET_URL
npm install
npm run dev                 # starts on :5173
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for Render + Vercel deployment.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 (Vite), React Router v7, Zustand, Tailwind CSS v4, Axios, Socket.io Client |
| Backend | Node.js, Express.js, Socket.io |
| Database | MongoDB, Mongoose |
| Cache / queues | Redis (ioredis), BullMQ, @socket.io/redis-adapter — all optional, graceful fallback |
| Auth | JWT (access + refresh), bcryptjs |
| Media | Cloudinary, Multer |
| Security | Helmet, express-rate-limit, express-mongo-sanitize, CORS |
| Testing | Custom smoke + load-test scripts (mongodb-memory-server, socket.io-client) |

---

## Design Decisions Worth Knowing

**Why one `Conversation` schema for both 1-to-1 and group chats?**
A group is a conversation with extra metadata. Splitting into two collections means every "get my chats" query hits two collections and merges results. One schema, one query, one index.

**Why cursor-based pagination for messages instead of skip/limit?**
`skip(N)` slows down linearly as N grows — MongoDB still walks past all skipped documents. Using `createdAt < cursor` with an index is equally fast at any scroll depth.

**Why hash refresh tokens before storing them?**
Same principle as password hashing. If the database leaks, the raw refresh tokens aren't directly usable. The client has the real token; the database has only its SHA-256 hash.

**Why is presence a Redis counter with a TTL instead of an in-memory map?**
An in-memory map dies with the process and can't be shared between instances, and a crashed tab stays "online" forever. A Redis key per user (`INCR`/`DECR` on connect/disconnect) with a 300s expiry refreshed by a 60s client heartbeat fixes both: unclean disconnects expire on their own, and every instance sees the same state. With no Redis configured the same code falls back to a process-local map — the app never fails to boot.

**Why does a message send carry a `clientId`, and why check it before uploading media?**
Networks time out after the server already stored the message; blind retries duplicate it. The client-generated UUID makes retries safe: the server returns the original message instead of creating a new one. Checking *before* the Cloudinary upload also means a retry never re-uploads files (and never orphans them). A unique index on `{conversation, clientId}` is the final guarantee — even two racing retries can't both win.

**Why do unread counts live in MongoDB instead of Redis?**
They're part of the conversation document the sidebar already loads — one `$inc` with `arrayFilters` updates every recipient's counter atomically in the same write that sets `lastMessage`. No extra round-trip, no cache to reconcile, works identically with or without Redis.

**Why does Multer use memory storage instead of disk?**
Files are buffers in RAM just long enough to stream to Cloudinary — the server never writes user uploads to its own filesystem. Cleaner to scale (no local disk cleanup) and avoids a class of path-traversal/disk-filling attack vectors.

---

## Testing & Verification

Two scripts, no test framework needed — they run against a real server process:

```bash
cd backend
npm run smoke       # 18 end-to-end assertions (spins up its own in-memory MongoDB)
npm run loadtest    # needs a running server: BASE_URL=http://localhost:5000 npm run loadtest
```

**`smoke.js`** covers: health reporting, registration, conversation creation,
idempotent dedup (same `clientId` twice), rejection without `clientId`,
server-side unread counting, notification creation + mark-read clearing,
live socket delivery, presence for call signalling, and the `after` offline-sync
cursor. Run it after any backend change — it's the regression net.

**`loadtest.js`** registers N users, opens sockets, and blasts messages through
the REST API with a configurable share of same-`clientId` retries (simulating a
flaky network). It reports REST and socket-delivery latency percentiles and
counts duplicates — a pass means zero duplicates survived. Latest local run
(5 users, 80 messages, 15 forced retries):

```
REST latency:       p50=16ms  p95=22ms  p99=46ms
Socket delivery:    p50=8ms   p95=13ms  p99=15ms
Messages received:  80 / 80   Duplicates: 0   Dedup hits: 15/15
```

---

## Future Improvements

- Voice/video call browser UI (WebRTC peer connection + media streams)
- Forward picker modal (choose target conversations from a list)
- Group creation/management UI
- Conversation info panel (shared media, member list, leave group)
- Push notifications (Web Push API / Firebase) for closed tabs
- End-to-end encryption (needs key exchange + device trust design first)
- Redis-backed rate limiting (for multi-instance deployments)
- Admin dashboard for moderation

---

## Author

Neeraj Tirumalasetty

