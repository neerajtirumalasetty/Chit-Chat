import crypto from "crypto";
import Message from "../models/Message.js";
import Conversation from "../models/Conversation.js";
import Notification from "../models/Notification.js";
import asyncHandler from "../utils/asyncHandler.js";
import { upload, resolveMediaType } from "../middleware/uploadMiddleware.js";
import {
  uploadBufferToCloudinary,
  deleteFromCloudinary,
  toCloudinaryResourceType,
} from "../services/cloudinaryService.js";
import { notifyUser } from "../services/notificationService.js";
import { getIO } from "../sockets/index.js";
import { conversationRoom } from "../sockets/chatSocket.js";

export const uploadMessageMedia = upload.array("files", 5);

const MEDIA_MIME_BY_EXT = {
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

// Cloudinary serves raw uploads as octet-stream/attachment with a nameless
// file, so documents are delivered through here: bytes are proxied from
// Cloudinary and re-labelled with the stored filename and a real mime type.
export const getMedia = async (req, res) => {
  const message = await Message.findById(req.params.messageId);
  if (!message || message.isDeletedForEveryone) {
    res.status(404);
    throw new Error("Message not found");
  }
  const item = message.media[Number(req.params.index)];
  if (!item) {
    res.status(404);
    throw new Error("Attachment not found");
  }
  const upstream = await fetch(item.url);
  if (!upstream.ok) {
    res.status(upstream.status);
    throw new Error("Attachment unavailable");
  }
  const buffer = Buffer.from(await upstream.arrayBuffer());
  const ext = (item.fileName || "").split(".").pop().toLowerCase();
  const safeName = (item.fileName || "attachment").replace(/["\\/\r\n]/g, "_");
  res.setHeader("Content-Type", MEDIA_MIME_BY_EXT[ext] || "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
  );
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(buffer);
};

// Wraps getIO() so a REST request never fails just because the socket layer
// isn't running (e.g. isolated unit tests, or sockets temporarily down) —
// real-time delivery degrades gracefully instead of taking the API down with it.
const safeEmit = (room, event, payload) => {
  try {
    getIO().to(room).emit(event, payload);
  } catch {
    // Socket layer not initialized — REST operation still succeeded, just no live broadcast.
  }
};
const assertParticipant = async (conversationId, userId) => {
  const conversation = await Conversation.findOne({
    _id: conversationId,
    participants: userId,
  });
  if (!conversation) {
    const err = new Error("Conversation not found or access denied");
    err.statusCode = 404;
    throw err;
  }
  return conversation;
};

const SENDER_POPULATE = [
  { path: "sender", select: "fullName username profilePic" },
  { path: "replyTo", select: "text sender media" },
];

export const sendMessage = asyncHandler(async (req, res) => {
  const { conversationId, text, replyTo, voiceNote, clientId } = req.body;

  if (!conversationId) {
    res.status(400);
    throw new Error("conversationId is required");
  }
  if (!clientId) {
    res.status(400);
    throw new Error(
      "clientId is required — the client generates a unique ID per message so retries are safe",
    );
  }
  if (!text && (!req.files || req.files.length === 0)) {
    res.status(400);
    throw new Error("Message must contain text or at least one attachment");
  }

  const conversation = await assertParticipant(conversationId, req.user._id);

  // Idempotency: if this clientId was already sent in this conversation (a
  // retry after a network timeout, say), return the original message instead
  // of creating a duplicate. The check runs BEFORE the media upload so a
  // retry never re-uploads files that already exist.
  const existing = await Message.findOne({ conversation: conversationId, clientId });
  if (existing) {
    const populated = await existing.populate(SENDER_POPULATE);
    return res.status(200).json({ success: true, message: populated, deduplicated: true });
  }

  let media = [];
  if (req.files && req.files.length > 0) {
    media = await Promise.all(
      req.files.map(async (file) => {
        const mediaType =
          voiceNote === "true" ? "voice_note" : resolveMediaType(file.mimetype);
        const result = await uploadBufferToCloudinary(file.buffer, {
          folder: `chat-app/${conversationId}`,
          resourceType: toCloudinaryResourceType(mediaType),
        });
        return {
          url: result.secure_url,
          publicId: result.public_id,
          type: mediaType,
          fileName: file.originalname,
          fileSize: file.size,
        };
      }),
    );
  }

  let message;
  try {
    message = await Message.create({
      conversation: conversationId,
      sender: req.user._id,
      clientId,
      text: text || "",
      media,
      replyTo: replyTo || null,
      deliveredTo: [{ user: req.user._id }], // sender has implicitly "received" their own message
    });
  } catch (err) {
    // Two retries racing each other: the unique index on
    // {conversation, clientId} lets exactly one win. Return the winner
    // instead of surfacing a 500 to the loser.
    if (err.code === 11000) {
      const winner = await Message.findOne({ conversation: conversationId, clientId });
      const populated = await winner.populate(SENDER_POPULATE);
      return res.status(200).json({ success: true, message: populated, deduplicated: true });
    }
    throw err;
  }

  // One atomic write: update the conversation's lastMessage for everyone and
  // bump the unread counter for every participant except the sender. The
  // arrayFilters scope the $inc to the right per-user settings rows.
  await Conversation.updateOne(
    { _id: conversationId },
    {
      $set: { lastMessage: message._id, lastMessageAt: message.createdAt },
      $inc: { "userSettings.$[other].unreadCount": 1 },
    },
    { arrayFilters: [{ "other.user": { $ne: req.user._id } }] },
  );

  const populated = await message.populate(SENDER_POPULATE);

  res.status(201).json({ success: true, message: populated });
  safeEmit(conversationRoom(conversationId), "message:new", populated);

  // Queue one notification per recipient (group messages fan out to every
  // member except the sender). With Redis this is a fire-and-forget queue
  // push; without it, it runs inline. Either way the send never blocks on
  // notification work — and a deduplicated retry above never re-notifies.
  const preview =
    (text || "").slice(0, 100) || (media.length > 0 ? "📎 Attachment" : "");
  conversation.participants
    .filter((p) => String(p) !== String(req.user._id))
    .forEach((recipientId) =>
      notifyUser({
        recipientId,
        senderId: req.user._id,
        type: "message",
        conversationId,
        messageId: message._id,
        text: preview,
      }),
    );
});

export const forwardMessage = asyncHandler(async (req, res) => {
  const { messageId, conversationIds, clientId } = req.body;
  if (
    !messageId ||
    !Array.isArray(conversationIds) ||
    conversationIds.length === 0
  ) {
    res.status(400);
    throw new Error(
      "messageId and at least one target conversationId are required",
    );
  }

  const original = await Message.findById(messageId);
  if (!original || original.isDeletedForEveryone) {
    res.status(404);
    throw new Error("Original message not found");
  }

  const forwarded = await Promise.all(
    conversationIds.map(async (convId) => {
      await assertParticipant(convId, req.user._id);

      // Same idempotency contract as sendMessage: the client may pass a
      // clientId so retrying a forward doesn't duplicate it. The unique
      // index is per (conversation, clientId), so one ID is safe to reuse
      // across different target conversations.
      const effectiveClientId = clientId || crypto.randomUUID();

      let msg;
      try {
        msg = await Message.create({
          conversation: convId,
          sender: req.user._id,
          clientId: effectiveClientId,
          text: original.text,
          media: original.media,
          forwardedFrom: {
            message: original._id,
            originalSender: original.sender,
          },
          deliveredTo: [{ user: req.user._id }],
        });
      } catch (err) {
        if (err.code === 11000) {
          return Message.findOne({ conversation: convId, clientId: effectiveClientId });
        }
        throw err;
      }

      await Conversation.updateOne(
        { _id: convId },
        {
          $set: { lastMessage: msg._id, lastMessageAt: msg.createdAt },
          $inc: { "userSettings.$[other].unreadCount": 1 },
        },
        { arrayFilters: [{ "other.user": { $ne: req.user._id } }] },
      );
      return msg;
    }),
  );

  res.status(201).json({ success: true, messages: forwarded });
  forwarded.forEach((msg) =>
    safeEmit(conversationRoom(msg.conversation), "message:new", msg),
  );
});

export const getMessages = asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  const { before, after, limit = 30 } = req.query;

  await assertParticipant(conversationId, req.user._id);

  const query = {
    conversation: conversationId,
    deletedFor: { $ne: req.user._id },
  };
  if (before) {
    const cursor = await Message.findById(before).select("createdAt");
    if (cursor) query.createdAt = { $lt: cursor.createdAt };
  }
  // "after" is the offline-sync cursor: give me everything newer than this
  // message, oldest first, so a client that was disconnected can append
  // exactly what it missed while away.
  if (after) {
    const anchor = await Message.findById(after).select("createdAt");
    if (anchor) query.createdAt = { $gt: anchor.createdAt };
  }

  const pageLimit = Math.min(Number(limit) || 30, 100);
  const isSync = Boolean(after) && !before;

  const messages = await Message.find(query)
    .sort({ createdAt: isSync ? 1 : -1 })
    .limit(pageLimit)
    .populate("sender", "fullName username profilePic")
    .populate("replyTo", "text sender media")
    .populate("reactions.user", "fullName username");

  // Normal (history) paging comes back newest-first and is reversed for
  // display; sync pages are already in chronological order.
  const ordered = isSync ? messages : messages.reverse();

  res.status(200).json({
    success: true,
    messages: ordered,
    hasMore: messages.length === pageLimit,
  });
});

export const searchMessages = asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  const { q } = req.query;
  if (!q) {
    return res.status(200).json({ success: true, messages: [] });
  }

  await assertParticipant(conversationId, req.user._id);

  const messages = await Message.find({
    conversation: conversationId,
    deletedFor: { $ne: req.user._id },
    isDeletedForEveryone: false,
    $text: { $search: q },
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("sender", "fullName username profilePic");

  res.status(200).json({ success: true, messages });
});

export const editMessage = asyncHandler(async (req, res) => {
  const { text } = req.body;
  const message = await Message.findById(req.params.id);

  if (!message) {
    res.status(404);
    throw new Error("Message not found");
  }
  if (String(message.sender) !== String(req.user._id)) {
    res.status(403);
    throw new Error("You can only edit your own messages");
  }
  if (message.isDeletedForEveryone) {
    res.status(400);
    throw new Error("Cannot edit a deleted message");
  }

  message.editHistory.push({ text: message.text });
  message.text = text;
  message.isEdited = true;
  await message.save();

  res.status(200).json({ success: true, message });
  safeEmit(conversationRoom(message.conversation), "message:edited", message);
});

export const deleteMessage = asyncHandler(async (req, res) => {
  const { mode = "me" } = req.query;
  const message = await Message.findById(req.params.id);

  if (!message) {
    res.status(404);
    throw new Error("Message not found");
  }

  if (mode === "everyone") {
    if (String(message.sender) !== String(req.user._id)) {
      res.status(403);
      throw new Error("Only the sender can delete a message for everyone");
    }
    // Clean up any uploaded media from Cloudinary before clearing the message
    await Promise.all(
      message.media.map((m) =>
        deleteFromCloudinary(
          m.publicId,
          toCloudinaryResourceType(m.type),
        ).catch(() => {}),
      ),
    );
    message.text = "";
    message.media = [];
    message.isDeletedForEveryone = true;
  } else {

    if (!message.deletedFor.some((id) => String(id) === String(req.user._id))) {
      message.deletedFor.push(req.user._id);
    }
  }

  await message.save();
  res.status(200).json({ success: true, message });
  safeEmit(conversationRoom(message.conversation), "message:deleted", {
    conversationId: String(message.conversation),
    messageId: message._id,
    mode,
    deletedBy: req.user._id,
  });
});

export const reactToMessage = asyncHandler(async (req, res) => {
  const { emoji } = req.body;
  if (!emoji) {
    res.status(400);
    throw new Error("emoji is required");
  }

  const message = await Message.findById(req.params.id);
  if (!message) {
    res.status(404);
    throw new Error("Message not found");
  }

  const existingIndex = message.reactions.findIndex(
    (r) => String(r.user) === String(req.user._id),
  );

  if (
    existingIndex !== -1 &&
    message.reactions[existingIndex].emoji === emoji
  ) {
    // Tapping the same emoji again removes the reaction (toggle behavior)
    message.reactions.splice(existingIndex, 1);
  } else if (existingIndex !== -1) {
    message.reactions[existingIndex].emoji = emoji;
  } else {
    message.reactions.push({ user: req.user._id, emoji });
  }

  await message.save();
  res.status(200).json({ success: true, reactions: message.reactions });
  safeEmit(conversationRoom(message.conversation), "message:reaction", {
    messageId: message._id,
    reactions: message.reactions,
  });
});

// @route   PUT /api/messages/:id/pin
// @access  Private
export const togglePinMessage = asyncHandler(async (req, res) => {
  const message = await Message.findById(req.params.id);
  if (!message) {
    res.status(404);
    throw new Error("Message not found");
  }

  message.isPinned = !message.isPinned;
  message.pinnedAt = message.isPinned ? new Date() : null;
  await message.save();

  res.status(200).json({ success: true, isPinned: message.isPinned });
});

// @route   PUT /api/messages/:id/star
// @access  Private
export const toggleStarMessage = asyncHandler(async (req, res) => {
  const message = await Message.findById(req.params.id);
  if (!message) {
    res.status(404);
    throw new Error("Message not found");
  }

  const idx = message.isStarredBy.findIndex(
    (id) => String(id) === String(req.user._id),
  );
  if (idx !== -1) {
    message.isStarredBy.splice(idx, 1);
  } else {
    message.isStarredBy.push(req.user._id);
  }
  await message.save();

  res.status(200).json({ success: true, isStarred: idx === -1 });
});

// @route   PUT /api/messages/:conversationId/read
// @access  Private
// Marks all unread messages in a conversation as read by the current user (bulk read receipt).
export const markConversationRead = asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  await assertParticipant(conversationId, req.user._id);

  await Message.updateMany(
    {
      conversation: conversationId,
      "readBy.user": { $ne: req.user._id },
    },
    { $push: { readBy: { user: req.user._id, at: new Date() } } },
  );

  // Opening a conversation means "I've seen everything here": reset the
  // unread badge and mark this chat's in-app notifications as read, so both
  // counters clear together instead of drifting apart.
  await Conversation.updateOne(
    { _id: conversationId },
    { $set: { "userSettings.$[me].unreadCount": 0 } },
    { arrayFilters: [{ "me.user": req.user._id }] },
  );
  await Notification.updateMany(
    { recipient: req.user._id, conversation: conversationId, isRead: false },
    { isRead: true },
  );

  res.status(200).json({ success: true });
});
