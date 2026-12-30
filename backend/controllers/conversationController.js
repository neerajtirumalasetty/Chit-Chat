import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import asyncHandler from "../utils/asyncHandler.js";

export const createOrGetDirectConversation = asyncHandler(async (req, res) => {
  const { userId } = req.body;
  if (!userId) {
    res.status(400);
    throw new Error("userId is required");
  }
  if (userId === String(req.user._id)) {
    res.status(400);
    throw new Error("Cannot start a conversation with yourself");
  }

  let conversation = await Conversation.findOne({
    isGroup: false,
    participants: { $all: [req.user._id, userId], $size: 2 },
  });

  if (!conversation) {
    conversation = await Conversation.create({
      isGroup: false,
      participants: [req.user._id, userId],
      // Seed a settings row for BOTH participants up front — the unread
      // badge lives there, so the counter has somewhere to land from day one.
      userSettings: [{ user: req.user._id }, { user: userId }],
    });
  } else if (
    !conversation.userSettings.some((s) => String(s.user) === String(req.user._id))
  ) {
    // Backfill for conversations created before settings rows were seeded.
    conversation.userSettings.push({ user: req.user._id });
    await conversation.save();
  }

  conversation = await conversation.populate(
    "participants",
    "fullName username profilePic status lastSeen"
  );

  res.status(200).json({ success: true, conversation });
});

export const getMyConversations = asyncHandler(async (req, res) => {
  const conversations = await Conversation.find({ participants: req.user._id })
    .populate("participants", "fullName username profilePic status lastSeen")
    // Only the fields the sidebar preview needs — a full lastMessage doc
    // carries reactions/read-receipt arrays that would bloat every list load.
    .populate("lastMessage", "text media isDeletedForEveryone createdAt")
    .sort({ lastMessageAt: -1 });

  // Backfill: every participant needs a userSettings row (the unread badge
  // lives there). Conversations created before this feature didn't have one,
  // so missing rows are added in a single bulk write. The guard makes it
  // idempotent — a row is only pushed when the user doesn't have one yet.
  const missingMine = conversations.filter(
    (c) => !c.userSettings.some((s) => String(s.user) === String(req.user._id)),
  );
  if (missingMine.length > 0) {
    await Conversation.updateMany(
      {
        _id: { $in: missingMine.map((c) => c._id) },
        "userSettings.user": { $ne: req.user._id },
      },
      {
        $push: {
          userSettings: {
            user: req.user._id,
            mutedUntil: null,
            isArchived: false,
            isPinned: false,
            unreadCount: 0,
          },
        },
      },
    );
  }

  const withSettings = conversations.map((conv) => {
    const mySettings = conv.userSettings.find((s) => String(s.user) === String(req.user._id));
    const obj = conv.toObject();
    obj.mySettings = mySettings || {
      mutedUntil: null,
      isArchived: false,
      isPinned: false,
      unreadCount: 0,
    };
    delete obj.userSettings;
    return obj;
  });

  res.status(200).json({ success: true, conversations: withSettings });
});

export const getConversationById = asyncHandler(async (req, res) => {
  const conversation = await Conversation.findOne({
    _id: req.params.id,
    participants: req.user._id,
  }).populate("participants", "fullName username profilePic status lastSeen");

  if (!conversation) {
    res.status(404);
    throw new Error("Conversation not found");
  }

  res.status(200).json({ success: true, conversation });
});

// Updates the current user's personal settings (mute/archive/pin) for a conversation.
export const updateConversationSettings = asyncHandler(async (req, res) => {
  const { isMuted, muteDurationMinutes, isArchived, isPinned } = req.body;

  const conversation = await Conversation.findOne({
    _id: req.params.id,
    participants: req.user._id,
  });
  if (!conversation) {
    res.status(404);
    throw new Error("Conversation not found");
  }

  let settings = conversation.userSettings.find((s) => String(s.user) === String(req.user._id));
  if (!settings) {
    settings = { user: req.user._id, mutedUntil: null, isArchived: false, isPinned: false, unreadCount: 0 };
    conversation.userSettings.push(settings);
    settings = conversation.userSettings[conversation.userSettings.length - 1];
  }

  if (isMuted === true) {
    settings.mutedUntil = muteDurationMinutes
      ? new Date(Date.now() + muteDurationMinutes * 60 * 1000)
      : new Date("2999-01-01"); // effectively "muted indefinitely"
  } else if (isMuted === false) {
    settings.mutedUntil = null;
  }
  if (isArchived !== undefined) settings.isArchived = isArchived;
  if (isPinned !== undefined) settings.isPinned = isPinned;

  await conversation.save();
  res.status(200).json({ success: true, settings });
});

// Powers the "media gallery" / "shared files" dashboard feature.
export const getConversationMedia = asyncHandler(async (req, res) => {
  const { type } = req.query; 
  const conversation = await Conversation.findOne({
    _id: req.params.id,
    participants: req.user._id,
  });
  if (!conversation) {
    res.status(404);
    throw new Error("Conversation not found");
  }

  const matchStage = {
    conversation: conversation._id,
    isDeletedForEveryone: false,
    media: { $exists: true, $not: { $size: 0 } },
  };
  // Filter by media type in the database instead of loading every message
  // of the conversation and filtering in JS afterwards.
  if (type) matchStage["media.type"] = type;

  const messages = await Message.find(matchStage)
    .sort({ createdAt: -1 })
    .limit(500) // gallery cap — a conversation with thousands of attachments shouldn't render them all
    .select("media sender createdAt");

  const allMedia = messages.flatMap((m) =>
    m.media.map((item) => ({ ...item.toObject(), sender: m.sender, sentAt: m.createdAt }))
  );

  res.status(200).json({ success: true, media: allMedia });
});
