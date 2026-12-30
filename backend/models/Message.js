import mongoose from "mongoose";

const reactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    emoji: { type: String, required: true },
  },
  { _id: false, timestamps: { createdAt: true, updatedAt: false } }
);

const mediaSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String },
    type: {
      type: String,
      enum: ["image", "video", "audio", "document", "voice_note"],
      required: true,
    },
    fileName: { type: String },
    fileSize: { type: Number },
    duration: { type: Number }, // seconds, for audio/video/voice notes
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Client-generated unique ID for this message within its conversation.
    // The client sends the same ID on every retry of the same logical
    // message, so the server can detect duplicates and return the original
    // instead of creating another one.
    clientId: {
      type: String,
      required: true,
    },

    // Plain text content. Empty string allowed when message is media-only.
    text: {
      type: String,
      default: "",
      maxlength: 5000,
    },

    media: [mediaSchema],

    // Reply-to support — references the original message
    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null,
    },

    // Forwarding — tracks the original message + original sender for "Forwarded from X" UI
    forwardedFrom: {
      message: { type: mongoose.Schema.Types.ObjectId, ref: "Message", default: null },
      originalSender: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },

    reactions: [reactionSchema],

    // Per-recipient delivery/read tracking — needed for group chats where
    // "read by all" vs "read by some" matters, and for accurate read-receipt UI.
    deliveredTo: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: { type: Date, default: Date.now },
      },
    ],
    readBy: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: { type: Date, default: Date.now },
      },
    ],

    // Edit history — only the latest text is shown, but we keep a trail
    isEdited: { type: Boolean, default: false },
    editHistory: [
      {
        text: String,
        editedAt: { type: Date, default: Date.now },
      },
    ],

    // Soft-delete semantics:
    // - deletedFor: per-user "delete for me" (message still exists, just hidden from these users)
    // - isDeletedForEveryone: "delete for everyone" (content is cleared, tombstone shown instead)
    deletedFor: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    isDeletedForEveryone: { type: Boolean, default: false },

    isPinned: { type: Boolean, default: false },
    pinnedAt: { type: Date, default: null },

    isStarredBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

// Infinite scroll: fetch messages for a conversation, newest first, paginated by _id/createdAt
messageSchema.index({ conversation: 1, createdAt: -1 });

// Idempotency: at most one message per (conversation, clientId). A retried
// send hits this unique index and is rejected with E11000, which the
// controller turns into "return the existing message" — so a flaky network
// can never produce duplicate messages.
messageSchema.index({ conversation: 1, clientId: 1 }, { unique: true });

// Message search within a conversation (and could be scoped globally per user)
messageSchema.index({ text: "text" });

// Quickly find pinned messages in a conversation
messageSchema.index({ conversation: 1, isPinned: 1 });

const Message = mongoose.model("Message", messageSchema);

export default Message;
