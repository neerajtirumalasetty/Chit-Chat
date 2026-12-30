import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { socketAuthMiddleware } from "./socketAuth.js";
import { registerChatHandlers } from "./chatSocket.js";
import { registerCallHandlers } from "./callSocket.js";
import { isRedisEnabled, getRedisPubSub } from "../config/redis.js";

let ioInstance = null;

export const initSocket = (httpServer) => {
  const rawOrigins = process.env.CLIENT_URL || "";
  const fromEnv = rawOrigins.split(",").map((o) => o.trim()).filter(Boolean);
  const devOrigins =
    process.env.NODE_ENV !== "production" ? ["http://localhost:5173"] : [];
  const allowedOrigins = [...new Set([...fromEnv, ...devOrigins])];

  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  // Multi-instance mode: by default socket.io only knows about connections
  // held by THIS process. Run two instances behind a load balancer and a
  // message sent via instance A would never reach a user connected to
  // instance B. The Redis adapter turns every instance into one logical
  // server by relaying events over a shared pub/sub bus.
  if (isRedisEnabled()) {
    const { pubClient, subClient } = getRedisPubSub();
    io.adapter(createAdapter(pubClient, subClient));
    console.log("Socket.io Redis adapter enabled — multi-instance ready");
  }

  io.use(socketAuthMiddleware);

  io.on("connection", (socket) => {
    registerChatHandlers(io, socket);
    registerCallHandlers(io, socket);

    socket.on("connect_error", (err) => {
      console.error("Socket connect_error:", err.message);
    });
  });

  ioInstance = io;
  return io;
};

export const getIO = () => {
  if (!ioInstance) {
    throw new Error("Socket.io has not been initialized yet — call initSocket() first");
  }
  return ioInstance;
};
