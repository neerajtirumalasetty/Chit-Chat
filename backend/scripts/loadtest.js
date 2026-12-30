// Load test: measures REST send latency and socket delivery latency, and
// proves the idempotency layer under simulated flaky networks.
//
// Usage:   node scripts/loadtest.js
// Env vars:
//   BASE_URL    target server            (default http://localhost:5000)
//   USERS       total users              (default 5)
//   MSGS        messages per conversation (default 20)
//   RETRY_RATE  fraction of sends retried with the same clientId (default 0.2)
//
// Notes:
//   - Registers fresh users, so point BASE_URL at a throwaway environment,
//     not production.
//   - Delivery latency compares the server's createdAt stamp with the
//     client's receive clock — only meaningful when both run on the same
//     machine (run against localhost).
//   - Default settings stay under the built-in rate limits (~105 requests).
//     For bigger runs, raise RATE_LIMIT_MAX and AUTH_RATE_LIMIT_MAX on the
//     server first.

import { io } from "socket.io-client";

const BASE_URL = process.env.BASE_URL || "http://localhost:5000";
const USERS = Number(process.env.USERS) || 5;
const MSGS = Number(process.env.MSGS) || 20;
const RETRY_RATE = Number(process.env.RETRY_RATE) || 0.2;
const DRAIN_MS = Number(process.env.DRAIN_MS) || 3000;

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

const fmt = (ms) => `${Math.round(ms)}ms`;

const postJson = async (path, body, token) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) {
    throw new Error(`Rate limited (429). Raise RATE_LIMIT_MAX / AUTH_RATE_LIMIT_MAX on the server, or use smaller USERS/MSGS.`);
  }
  return { status: res.status, data };
};

const main = async () => {
  const suffix = Date.now().toString(36);
  console.log(`Load test → ${BASE_URL}`);
  console.log(`users=${USERS}  msgs/user=${MSGS}  retryRate=${RETRY_RATE}\n`);

  console.log("Registering users...");
  const users = [];
  for (let i = 0; i < USERS; i += 1) {
    const { status, data } = await postJson("/api/auth/register", {
      fullName: `Load User ${i}`,
      username: `lt_${suffix}_${i}`,
      email: `lt_${suffix}_${i}@load.test`,
      password: "Load1234!",
    });
    if (status !== 201 || !data.accessToken) {
      throw new Error(`Registration failed for user ${i}: ${JSON.stringify(data)}`);
    }
    users.push({ token: data.accessToken, id: data.user._id });
  }
  console.log(`  ${users.length} users registered\n`);

  console.log("Creating conversations...");
  const conversations = [];
  for (let i = 1; i < USERS; i += 1) {
    const { status, data } = await postJson("/api/chats", { userId: users[i].id }, users[0].token);
    if (status !== 200 || !data.conversation?._id) {
      throw new Error(`Conversation creation failed for user ${i}: ${JSON.stringify(data)}`);
    }
    conversations.push(data.conversation._id);
  }
  console.log(`  ${conversations.length} conversations ready\n`);

  console.log("Connecting recipient sockets...");
  const sockets = [];
  const received = [];
  const deliveryLatencies = [];

  for (let i = 1; i < USERS; i += 1) {
    const socket = io(BASE_URL, { auth: { token: users[i].token }, transports: ["websocket"] });
    socket.on("message:new", (message) => {
      received.push(message);
      // createdAt is stamped server-side; same machine means same clock,
      // so the delta is a fair end-to-end delivery measurement.
      deliveryLatencies.push(Date.now() - new Date(message.createdAt).getTime());
    });
    sockets.push(socket);
  }
  await Promise.all(
    sockets.map(
      (s) =>
        new Promise((resolve, reject) => {
          s.once("connect", resolve);
          s.once("connect_error", reject);
          setTimeout(() => reject(new Error("socket connect timeout")), 15000);
        }),
    ),
  );
  console.log(`  ${sockets.length} sockets connected\n`);

  console.log(`Sending ${(USERS - 1) * MSGS} messages (with ${Math.round(RETRY_RATE * 100)}% retry rate)...`);
  const restLatencies = [];
  let retryCount = 0;
  let dedupHits = 0;

  for (let i = 1; i < USERS; i += 1) {
    const convId = conversations[i - 1];
    for (let m = 0; m < MSGS; m += 1) {
      const clientId = `lt-${i}-${m}`;

      // FormData mirrors exactly what the real frontend sends.
      const buildForm = () => {
        const form = new FormData();
        form.append("conversationId", convId);
        form.append("text", `load message ${i}-${m}`);
        form.append("clientId", clientId);
        return form;
      };

      const sendOnce = async () => {
        const t0 = Date.now();
        const res = await fetch(`${BASE_URL}/api/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${users[0].token}` },
          body: buildForm(),
        });
        restLatencies.push(Date.now() - t0);
        const data = await res.json().catch(() => ({}));
        if (res.status === 429) {
          throw new Error("Rate limited mid-run (429) — raise RATE_LIMIT_MAX on the server.");
        }
        return { status: res.status, data };
      };

      const first = await sendOnce();
      if (first.status !== 201) {
        throw new Error(`Send failed (${first.status}): ${JSON.stringify(first.data)}`);
      }

      // Simulate a flaky network: retry a fraction of sends with the SAME
      // clientId. Idempotency must return the original, never a duplicate.
      if (Math.random() < RETRY_RATE) {
        retryCount += 1;
        const retry = await sendOnce();
        if (!(retry.status === 200 && retry.data.deduplicated === true)) {
          throw new Error(
            `Retry was NOT deduplicated! status=${retry.status} dedup=${retry.data.deduplicated} — idempotency is broken`,
          );
        }
        dedupHits += 1;
      }
    }
  }
  console.log(`  done — letting sockets drain...\n`);
  await new Promise((r) => setTimeout(r, DRAIN_MS));

  // Duplicate detection: each (conversation, clientId) must appear exactly once
  const seen = new Map();
  let duplicates = 0;
  for (const message of received) {
    const key = `${message.conversation}:${message.clientId}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > 1) duplicates += 1;
  }

  const sortedRest = [...restLatencies].sort((a, b) => a - b);
  const sortedDelivery = [...deliveryLatencies].sort((a, b) => a - b);
  const expected = (USERS - 1) * MSGS;

  console.log("=== Results ===");
  console.log(`REST sends:         ${restLatencies.length} (${retryCount} were flaky-network retries)`);
  console.log(`REST latency:       p50=${fmt(percentile(sortedRest, 50))}  p95=${fmt(percentile(sortedRest, 95))}  p99=${fmt(percentile(sortedRest, 99))}`);
  console.log(`Socket delivery:    p50=${fmt(percentile(sortedDelivery, 50))}  p95=${fmt(percentile(sortedDelivery, 95))}  p99=${fmt(percentile(sortedDelivery, 99))}  (n=${deliveryLatencies.length})`);
  console.log(`Messages received:  ${received.length} / ${expected} expected`);
  console.log(`Duplicates:         ${duplicates} ${duplicates === 0 ? "(idempotency holding)" : "(BUG — duplicates leaked through!)"}`);
  console.log(`Server dedup hits:  ${dedupHits}`);

  const ok =
    duplicates === 0 &&
    received.length === expected &&
    dedupHits === retryCount;
  console.log(ok ? "\nLOAD TEST: PASS" : "\nLOAD TEST: FAIL");

  sockets.forEach((s) => s.disconnect());
  process.exit(ok ? 0 : 1);
};

main().catch((err) => {
  console.error(`\nLOAD TEST ERROR: ${err.message}`);
  process.exit(1);
});