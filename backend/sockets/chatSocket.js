import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import User from "../models/User.js";
import {
  addPresence,
  removePresence,
  refreshPresence,
} from "../services/presenceService.js";

const conversationRoom = (conversationId) => `conversation:${conversationId}`;
const userRoom = (userId) => `user:${userId}`;

export const registerChatHandlers = (io, socket) => {
  const userId = String(socket.user._id);

  const handleConnection = async () => {
    try {
      const cameOnline = await addPresence(userId);
      socket.join(userRoom(userId));

      const conversations = await Conversation.find({ participants: userId }).select("_id participants");
      conversations.forEach((c) => socket.join(conversationRoom(c._id)));

      if (cameOnline) {
        await User.findByIdAndUpdate(userId, { status: "online" });
        const peerIds = new Set();
        conversations.forEach((c) => c.participants.forEach((p) => peerIds.add(String(p))));
        peerIds.delete(userId);
        peerIds.forEach((peerId) => io.to(userRoom(peerId)).emit("presence:online", { userId }));
      }
    } catch (err) {
      // A failed presence/room setup must not kill the socket or crash the
      // process — the client still gets a working (if degraded) connection.
      console.error(`Socket setup failed for ${userId}: ${err.message}`);
    }
  };
  handleConnection();

  // Clients send this every 60s. The presence key has a 5-minute TTL, so a
  // tab that vanished without a clean disconnect (crash, cable pulled)
  // stops counting as "online" on its own instead of lingering forever.
  socket.on("presence:ping", () => {
    refreshPresence(userId);
  });

  socket.on("typing:start", ({ conversationId }) => {
    socket.to(conversationRoom(conversationId)).emit("typing:start", {
      conversationId,
      userId,
    });
  });

  socket.on("typing:stop", ({ conversationId }) => {
    socket.to(conversationRoom(conversationId)).emit("typing:stop", {
      conversationId,
      userId,
    });
  });

  socket.on("conversation:join", ({ conversationId }) => {
    socket.join(conversationRoom(conversationId));
  });

  socket.on("conversation:leave", ({ conversationId }) => {
    socket.leave(conversationRoom(conversationId));
  });

  socket.on("message:read", async ({ conversationId, messageId }) => {
    try {
      await Message.findByIdAndUpdate(messageId, {
        $addToSet: { readBy: { user: userId, at: new Date() } },
      });
      socket.to(conversationRoom(conversationId)).emit("message:read", {
        conversationId,
        messageId,
        userId,
        at: new Date(),
      });
    } catch {
    }
  });

  socket.on("message:delivered", async ({ conversationId, messageId }) => {
    try {
      await Message.findByIdAndUpdate(messageId, {
        $addToSet: { deliveredTo: { user: userId, at: new Date() } },
      });
      socket.to(conversationRoom(conversationId)).emit("message:delivered", {
        conversationId,
        messageId,
        userId,
      });
    } catch {
    }
  });

  socket.on("disconnect", async () => {
    try {
      const wentOffline = await removePresence(userId);
      if (wentOffline) {
        const lastSeen = new Date();
        await User.findByIdAndUpdate(userId, { status: "offline", lastSeen });

        const conversations = await Conversation.find({ participants: userId }).select(
          "participants"
        );
        const peerIds = new Set();
        conversations.forEach((c) => c.participants.forEach((p) => peerIds.add(String(p))));
        peerIds.delete(userId);
        peerIds.forEach((peerId) =>
          io.to(userRoom(peerId)).emit("presence:offline", { userId, lastSeen })
        );
      }
    } catch (err) {
      console.error(`Socket disconnect handling failed for ${userId}: ${err.message}`);
    }
  });
};

export { conversationRoom, userRoom };