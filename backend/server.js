// dotenv/config MUST be the first import: ES module imports are evaluated
// before this file's body, and other modules (e.g. rateLimitMiddleware) read
// process.env at module scope. This guarantees .env is loaded for all of them.
import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";
import { createServer } from "http";

import connectDB, { isDbConnected } from "./config/db.js";
import { initRedis, getRedisStatus, disconnectRedis } from "./config/redis.js";
import {
  startNotificationWorker,
  stopNotificationWorker,
  isQueueEnabled,
} from "./services/notificationService.js";
import { initSocket } from "./sockets/index.js";
import { errorHandler, notFound } from "./middleware/errorMiddleware.js";
import authRoutes from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import conversationRoutes from "./routes/conversationRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import groupRoutes from "./routes/groupRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";

const app = express();
const httpServer = createServer(app);

// Security & Core Middleware 
app.use(helmet());

// CORS
// CLIENT_URL is a comma-separated list so you can whitelist multiple origins,
// e.g. "https://your-app.vercel.app,https://your-app-preview.vercel.app"
// In development, localhost:5173 is always allowed.
const getAllowedOrigins = () => {
  const raw = process.env.CLIENT_URL || "";
  const fromEnv = raw.split(",").map((o) => o.trim()).filter(Boolean);
  const devOrigins =
    process.env.NODE_ENV !== "production" ? ["http://localhost:5173"] : [];
  return [...new Set([...fromEnv, ...devOrigins])];
};

const corsOptions = {
  origin: (origin, callback) => {
    const allowed = getAllowedOrigins();
    // allow requests with no origin (e.g. Postman, curl, server-to-server)
    if (!origin || allowed.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked: origin ${origin} not in allowlist`));
    }
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(mongoSanitize());

if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

// Global rate limiter — prevents brute force / abuse.
// Configurable via env so load tests can raise it without a code change.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.RATE_LIMIT_MAX) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: "Too many requests, please try again later.",
});
app.use("/api", apiLimiter);

// Health Check
// Always 200 while the process is alive. Render restarts a service whose
// health check fails — with a sleeping free-tier Atlas cluster that would
// crash-loop forever. Instead the server starts regardless and REPORTS what
// is connected; the DB retry loop in config/db.js fixes itself in the
// background. "instance" lets you tell apart replicas when scaled horizontally.
app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    db: isDbConnected() ? "connected" : "connecting",
    redis: getRedisStatus(),
    jobs: isQueueEnabled() ? "queue" : "inline",
    instance: process.env.INSTANCE_ID || "1",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/chats", conversationRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/notifications", notificationRoutes);

// Error Handling
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  // Neither initRedis nor startNotificationWorker ever throws — without
  // Redis the app degrades to single-instance mode (in-memory presence,
  // inline notifications) instead of failing to boot.
  await initRedis();

  const io = initSocket(httpServer); // attaches the Redis adapter when enabled
  app.set("io", io);

  await startNotificationWorker();

  httpServer.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`);
  });

  // Deliberately NOT awaited: if the database is asleep, the server still
  // comes up and answers health checks while connectDB() retries every 5s.
  // Mongoose buffers incoming queries until the connection lands.
  connectDB();
};

// Render (and most PaaS platforms) send SIGTERM before force-killing the process.
// Close the HTTP server first so no new connections arrive, then shut down the
// background worker, Redis, and the DB connection cleanly. Without this,
// in-flight DB writes on redeploy can corrupt.
const gracefulShutdown = async (signal) => {
  console.log(`${signal} received — shutting down gracefully`);
  httpServer.close(async () => {
    await stopNotificationWorker().catch(() => {});
    await disconnectRedis();
    await import("mongoose").then(({ default: mongoose }) => mongoose.connection.close(false));
    console.log("HTTP server, worker, Redis, and MongoDB connections closed");
    process.exit(0);
  });
  // Force-exit after 10s if something hangs during shutdown
  setTimeout(() => {
    console.error("Forced exit after 10s shutdown timeout");
    process.exit(1);
  }, 10_000);
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// Log stray rejections instead of crashing: a fire-and-forget promise (a
// failed socket emit, a queue hiccup) must not take down every connected user.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});

startServer();

export default app;