import IORedis from "ioredis";

// Optional Redis layer.
//
// If REDIS_URL is not set (or Redis is unreachable), the app runs in
// "single-instance fallback" mode: presence is tracked in process memory,
// notifications are processed inline, and sockets are not shared between
// instances. Everything keeps working — Redis is what unlocks multi-instance
// scaling and background job processing, not a hard dependency.

let mainClient = null;
let pubClient = null;
let subClient = null;
let status = "not-configured"; // not-configured | connecting | ready | error

// Turns a redis:// or rediss:// URL into ioredis connection options.
export const parseRedisUrl = (url) => {
  const parsed = new URL(url);
  const options = {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    // BullMQ uses blocking commands; a per-command retry limit would break
    // its workers, so retries are unlimited but back off between attempts.
    maxRetriesPerRequest: null,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  };
  if (parsed.username) options.username = decodeURIComponent(parsed.username);
  if (parsed.password) options.password = decodeURIComponent(parsed.password);
  if (parsed.protocol === "rediss:") options.tls = { servername: parsed.hostname };
  if (parsed.pathname && parsed.pathname.length > 1) {
    options.db = Number(parsed.pathname.slice(1));
  }
  return options;
};

const watchForErrors = (client, label) => {
  // Without an "error" listener, one transient ECONNREFUSED would crash the
  // whole process. ioredis emits the error and then reconnects on its own.
  client.on("error", (err) => {
    status = "error";
    console.error(`Redis (${label}) error: ${err.message}`);
  });
};

export const initRedis = async () => {
  const url = process.env.REDIS_URL;
  if (!url) {
    status = "not-configured";
    console.log("REDIS_URL is not set — running in single-instance fallback mode");
    return;
  }

  try {
    const options = parseRedisUrl(url);
    mainClient = new IORedis(options);
    pubClient = mainClient.duplicate();
    subClient = mainClient.duplicate();

    watchForErrors(mainClient, "main");
    watchForErrors(pubClient, "pub");
    watchForErrors(subClient, "sub");

    mainClient.on("ready", () => {
      status = "ready";
      console.log("Redis connected");
    });

    status = "connecting";
    await mainClient.ping();
  } catch (err) {
    // Redis being down at startup must not take the app down. The clients
    // keep retrying in the background; if they connect later, the "ready"
    // handler flips the status and everything that waits on Redis starts
    // working on its own.
    status = "error";
    console.error(
      `Redis unreachable at startup (${err.message}) — will keep retrying in the background`,
    );
  }
};

export const getRedis = () => mainClient;
export const getRedisPubSub = () => ({ pubClient, subClient });
export const isRedisEnabled = () => mainClient !== null;
export const isRedisReady = () => status === "ready";
export const getRedisStatus = () => status;

// Fresh connection options for BullMQ (each Queue/Worker needs its own client)
export const redisConnectionOptions = () => parseRedisUrl(process.env.REDIS_URL);

export const disconnectRedis = async () => {
  await Promise.allSettled([
    mainClient?.quit(),
    pubClient?.quit(),
    subClient?.quit(),
  ]);
};