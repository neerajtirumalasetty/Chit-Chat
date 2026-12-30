import { getRedis, isRedisReady } from "../config/redis.js";

// Presence tracking: who is online right now.
//
// With Redis, presence is a counter per user (`presence:{userId}`) holding
// the number of live sockets, with a 5-minute expiry that every socket
// refreshes via heartbeat. A counter (not a simple flag) because one user
// can have several tabs/devices open — they only go offline when the count
// reaches zero. The expiry is the safety net: if a phone dies without
// sending a clean disconnect, the key evaporates and the user stops showing
// as online instead of being a zombie forever.
//
// Without Redis, the same logic runs against a process-local Map. That
// works for a single instance; it just can't be shared across instances.

const PRESENCE_TTL_SECONDS = 300;
const localCounts = new Map(); // userId -> socket count (fallback mode)

const key = (userId) => `presence:${userId}`;

// Returns true when this is the user's first live socket (they came online).
export const addPresence = async (userId) => {
  const id = String(userId);

  if (isRedisReady()) {
    try {
      const redis = getRedis();
      const count = await redis.incr(key(id));
      await redis.expire(key(id), PRESENCE_TTL_SECONDS);
      return count === 1;
    } catch (err) {
      console.error(`Presence incr failed, using local fallback: ${err.message}`);
    }
  }

  const count = (localCounts.get(id) || 0) + 1;
  localCounts.set(id, count);
  return count === 1;
};

// Returns true when this was the user's last live socket (they went offline).
export const removePresence = async (userId) => {
  const id = String(userId);

  if (isRedisReady()) {
    try {
      const redis = getRedis();
      const count = await redis.decr(key(id));
      if (count <= 0) {
        await redis.del(key(id));
        return true;
      }
      return false;
    } catch (err) {
      console.error(`Presence decr failed, using local fallback: ${err.message}`);
    }
  }

  const count = (localCounts.get(id) || 0) - 1;
  if (count <= 0) {
    localCounts.delete(id);
    return true;
  }
  localCounts.set(id, count);
  return false;
};

// Heartbeat: the client pings every 60s so the TTL keeps sliding forward
// while the tab is open.
export const refreshPresence = async (userId) => {
  if (!isRedisReady()) return;
  try {
    await getRedis().expire(key(String(userId)), PRESENCE_TTL_SECONDS);
  } catch (err) {
    console.error(`Presence refresh failed: ${err.message}`);
  }
};

export const isUserOnline = async (userId) => {
  const id = String(userId);

  if (isRedisReady()) {
    try {
      return (await getRedis().exists(key(id))) === 1;
    } catch (err) {
      console.error(`Presence check failed, using local fallback: ${err.message}`);
    }
  }

  return localCounts.has(id);
};