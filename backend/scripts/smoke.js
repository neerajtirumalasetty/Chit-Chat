// End-to-end smoke test that runs against a REAL server process.
//
// Boots an in-memory MongoDB, starts the backend against it (with no
// REDIS_URL, so it verifies the single-instance fallback mode the app uses
// when Redis isn't configured), then exercises the core guarantees:
//   1. idempotent sends (same clientId twice → one message)
//   2. unread counters (+1 on receive, 0 after markRead)
//   3. notifications (created on send, cleared on markRead)
//   4. offline sync (the "after" cursor returns exactly the missed messages)
//   5. presence (call signalling proves the online check works)
//
// Run with:  node scripts/smoke.js
// First run downloads a mongod binary (cached afterwards by
// mongodb-memory-server).

import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { MongoMemoryServer } from "mongodb-memory-server";
import { io } from "socket.io-client";

const BACKEND_DIR = fileURLToPath(new URL("..", import.meta.url));
const PORT = 5055;
const BASE = `http://127.0.0.1:${PORT}`;

let serverProcess = null;
let mongo = null;
let failures = 0;

const check = (name, condition, detail = "") => {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const api = async (path, { method = "GET", token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Polls fn until it returns something truthy (or the timeout expires).
// Used where a background process (inline notification, socket presence)
// finishes slightly after the HTTP response that triggered it.
const waitFor = async (fn, { timeout = 3000, interval = 200 } = {}) => {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(interval);
  }
  return last;
};

const connectSocket = async (token) => {
  const socket = io(BASE, { auth: { token }, transports: ["websocket"] });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    setTimeout(() => reject(new Error("socket connect timeout")), 10000);
  });
  return socket;
};

const main = async () => {
  console.log("Starting in-memory MongoDB...");
  mongo = await MongoMemoryServer.create();

  console.log("Starting server (no REDIS_URL — fallback mode)...");
  serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(PORT),
      MONGO_URI: mongo.getUri(),
      JWT_SECRET: "smoke-test-access-secret-not-for-production",
      JWT_REFRESH_SECRET: "smoke-test-refresh-secret-not-for-production",
      CLIENT_URL: "",
      // REDIS_URL deliberately unset: verifies the fallback mode.
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));

  // Wait until the server is up AND the DB connection landed
  const healthy = await waitFor(
    async () => {
      try {
        const res = await fetch(`${BASE}/api/health`);
        if (!res.ok) return null;
        const health = await res.json();
        return health.db === "connected" ? health : null;
      } catch {
        return null;
      }
    },
    { timeout: 60000 },
  );
  if (!healthy) throw new Error("Server did not become healthy in time");
  console.log(`Health: ${JSON.stringify(healthy)}\n`);

  check("health reports db connected", healthy.db === "connected");
  check("health reports redis not configured (fallback mode)", healthy.redis === "not-configured");
  check("health reports inline jobs (no queue)", healthy.jobs === "inline");

  // --- Google auth endpoint (degrades gracefully when GOOGLE_CLIENT_ID is unset) ---
  const gNoToken = await api("/api/auth/google", { method: "POST", body: {} });
  check("google endpoint rejects missing idToken (400)", gNoToken.status === 400);
  const gFake = await api("/api/auth/google", { method: "POST", body: { idToken: "not-a-real-token" } });
  check("google endpoint reports unconfigured (500) without GOOGLE_CLIENT_ID", gFake.status === 500);

  // --- Register two users ---
  const suffix = Date.now().toString(36);
  const alice = await api("/api/auth/register", {
    method: "POST",
    body: {
      fullName: "Alice Smoke",
      username: `alice_${suffix}`,
      email: `alice_${suffix}@smoke.test`,
      password: "Smoke1234!",
    },
  });
  const bob = await api("/api/auth/register", {
    method: "POST",
    body: {
      fullName: "Bob Smoke",
      username: `bob_${suffix}`,
      email: `bob_${suffix}@smoke.test`,
      password: "Smoke1234!",
    },
  });
  check("register Alice", alice.status === 201 && Boolean(alice.data.accessToken));
  check("register Bob", bob.status === 201 && Boolean(bob.data.accessToken));
  if (!alice.data.accessToken || !bob.data.accessToken) {
    throw new Error("Registration failed — cannot continue");
  }
  const aliceToken = alice.data.accessToken;
  const bobToken = bob.data.accessToken;
  const aliceId = alice.data.user._id;

  // --- Conversation ---
  const conv = await api("/api/chats", {
    method: "POST",
    token: aliceToken,
    body: { userId: bob.data.user._id },
  });
  check("create direct conversation", conv.status === 200 && Boolean(conv.data.conversation?._id));
  const convId = conv.data.conversation._id;

  // --- Idempotent send ---
  const clientId = "smoke-client-1";
  const send1 = await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "hello bob", clientId },
  });
  check("first send creates the message", send1.status === 201 && Boolean(send1.data.message?._id));

  const send2 = await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "hello bob", clientId },
  });
  check(
    "retry with same clientId is deduplicated",
    send2.status === 200 &&
      send2.data.deduplicated === true &&
      send2.data.message?._id === send1.data.message?._id,
    `status=${send2.status} dedup=${send2.data.deduplicated}`,
  );

  const send3 = await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "no id here" },
  });
  check("send without clientId is rejected", send3.status === 400);

  // --- Unread counter ---
  const bobConvs = await api("/api/chats", { token: bobToken });
  const bobConv = bobConvs.data.conversations?.find((c) => c._id === convId);
  check(
    "Bob's unreadCount is 1 (deduped retry did not double-count)",
    bobConv?.mySettings?.unreadCount === 1,
    `got ${bobConv?.mySettings?.unreadCount}`,
  );

  // --- Notification (created inline by the send; may land just after the response) ---
  // The API populates conversation into an object; live socket payloads carry
  // a raw id — normalize both to a string before comparing.
  const notifConvId = (n) => String(n.conversation?._id || n.conversation);
  const bobNotifs = await waitFor(async () => {
    const r = await api("/api/notifications", { token: bobToken });
    return r.data.notifications?.some((n) => notifConvId(n) === convId) ? r : null;
  });
  check("Bob received a notification for the message", Boolean(bobNotifs));

  // --- Sockets: live delivery + presence ---
  const aliceSocket = await connectSocket(aliceToken);
  const bobSocket = await connectSocket(bobToken);
  check("both sockets connected", true);

  const livePromise = new Promise((resolve) => bobSocket.once("message:new", resolve));
  await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "live one", clientId: "smoke-client-2" },
  });
  const liveMessage = await Promise.race([
    livePromise,
    sleep(5000).then(() => null),
  ]);
  check("Bob's socket received the live message", liveMessage?.text === "live one");

  // Presence: Bob tries to call Alice. If presence says she's online, the
  // server routes call:incoming to her socket (instead of call:unavailable).
  let incomingCall = null;
  let callUnavailable = false;
  aliceSocket.on("call:incoming", (data) => { incomingCall = data; });
  bobSocket.on("call:unavailable", () => { callUnavailable = true; });
  for (let i = 0; i < 10 && !incomingCall; i += 1) {
    bobSocket.emit("call:initiate", {
      toUserId: aliceId,
      offer: {},
      callType: "audio",
      conversationId: convId,
    });
    await sleep(300);
  }
  check(
    "presence: Alice counts as online for call signalling",
    Boolean(incomingCall),
    callUnavailable ? "server replied call:unavailable" : "no call:incoming received",
  );

  // --- markRead clears unread + notifications ---
  await api(`/api/messages/${convId}/read`, { method: "PUT", token: bobToken });
  const bobConvs2 = await api("/api/chats", { token: bobToken });
  const bobConv2 = bobConvs2.data.conversations?.find((c) => c._id === convId);
  check("unreadCount reset to 0 after markRead", bobConv2?.mySettings?.unreadCount === 0);

  const bobNotifs2 = await api("/api/notifications", { token: bobToken });
  const chatNotifsUnread = bobNotifs2.data.notifications?.filter(
    (n) => notifConvId(n) === convId && !n.isRead,
  );
  check("this chat's notifications marked read", chatNotifsUnread?.length === 0);

  // --- Offline sync via the "after" cursor ---
  const bobHistory = await api(`/api/messages/${convId}?limit=100`, { token: bobToken });
  const history = bobHistory.data.messages || [];
  const lastSeenId = history[history.length - 1]?._id;
  check("Bob has message history to sync from", Boolean(lastSeenId));

  // Alice sends two messages "while Bob is away" (he just doesn't read them)
  await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "missed 1", clientId: "smoke-client-3" },
  });
  await api("/api/messages", {
    method: "POST",
    token: aliceToken,
    body: { conversationId: convId, text: "missed 2", clientId: "smoke-client-4" },
  });

  const sync = await api(`/api/messages/${convId}?after=${lastSeenId}`, { token: bobToken });
  const synced = sync.data.messages || [];
  check(
    "after-cursor returns exactly the missed messages, oldest first",
    synced.length === 2 && synced[0].text === "missed 1" && synced[1].text === "missed 2",
    `got ${synced.length}: ${synced.map((m) => m.text).join(", ")}`,
  );

  aliceSocket.disconnect();
  bobSocket.disconnect();
};

const cleanup = async () => {
  serverProcess?.kill("SIGTERM");
  await mongo?.stop();
};

main()
  .catch((err) => {
    failures += 1;
    console.error("\nSMOKE TEST ERROR:", err.message);
  })
  .finally(async () => {
    await cleanup();
    console.log(
      failures === 0
        ? "\nSMOKE TEST: ALL CHECKS PASSED"
        : `\nSMOKE TEST: ${failures} CHECK(S) FAILED`,
    );
    process.exit(failures === 0 ? 0 : 1);
  });