import { useEffect, useRef } from "react";
import { getSocket } from "../services/socket";
import { useChatStore } from "../store/chatStore";
import { useAuthStore } from "../store/authStore";

// The server stores presence with a 5-minute TTL that this ping keeps
// sliding forward — a tab that dies without a clean disconnect (crash,
// laptop lid closed) stops showing as "online" on its own.
const PRESENCE_PING_INTERVAL_MS = 60_000;

export const useSocketListeners = () => {
  const currentUser = useAuthStore((s) => s.user);
  const addIncomingMessage = useChatStore((s) => s.addIncomingMessage);
  const updateMessageInPlace = useChatStore((s) => s.updateMessageInPlace);
  const setUserOnline = useChatStore((s) => s.setUserOnline);
  const setUserOffline = useChatStore((s) => s.setUserOffline);
  const setUserTyping = useChatStore((s) => s.setUserTyping);
  const incrementUnread = useChatStore((s) => s.incrementUnread);
  const touchConversationPreview = useChatStore(
    (s) => s.touchConversationPreview,
  );
  const addNotification = useChatStore((s) => s.addNotification);
  const loadConversations = useChatStore((s) => s.loadConversations);
  const syncMissedMessages = useChatStore((s) => s.syncMissedMessages);

  // Distinguishes the very first connect (initial loads already handle it)
  // from a reconnect after a dropped connection (needs a catch-up sync).
  const hasConnectedOnce = useRef(false);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onNewMessage = (message) => {
      addIncomingMessage(message);

      const senderId = message.sender?._id || message.sender;
      const isMine = String(senderId) === String(currentUser?._id);
      const isActiveChat =
        useChatStore.getState().activeConversationId === message.conversation;

      // Sidebar preview stays fresh for everyone...
      touchConversationPreview(message.conversation, message);

      // ...but the unread badge only ticks up for someone else's message
      // in a chat we don't currently have open.
      if (!isMine && !isActiveChat) {
        incrementUnread(message.conversation);
      }
    };

    const onEditedMessage = (message) =>
      updateMessageInPlace(message.conversation, message._id, message);

    const onDeletedMessage = ({ messageId, mode, conversationId }) => {
      if (mode === "everyone") {
        updateMessageInPlace(conversationId, messageId, {
          isDeletedForEveryone: true,
          text: "",
          media: [],
        });
      }
    };

    const onReaction = ({ messageId, reactions, conversationId }) =>
      updateMessageInPlace(conversationId, messageId, { reactions });

    const onPresenceOnline = ({ userId }) => setUserOnline(userId);
    const onPresenceOffline = ({ userId }) => setUserOffline(userId);

    const onTypingStart = ({ conversationId, userId }) =>
      setUserTyping(conversationId, userId, true);
    const onTypingStop = ({ conversationId, userId }) =>
      setUserTyping(conversationId, userId, false);

    const onNotification = (notification) => addNotification(notification);

    // Reconnected after a dropped connection: refresh the conversation list
    // (badges, previews) and pull any messages that arrived while offline
    // via the server's "after" cursor. Without this, a blip could mean
    // silently missing messages.
    const onConnect = () => {
      if (hasConnectedOnce.current) {
        loadConversations();
        syncMissedMessages(useChatStore.getState().activeConversationId);
      }
      hasConnectedOnce.current = true;
    };

    socket.on("connect", onConnect);
    socket.on("message:new", onNewMessage);
    socket.on("message:edited", onEditedMessage);
    socket.on("message:deleted", onDeletedMessage);
    socket.on("message:reaction", onReaction);
    socket.on("presence:online", onPresenceOnline);
    socket.on("presence:offline", onPresenceOffline);
    socket.on("typing:start", onTypingStart);
    socket.on("typing:stop", onTypingStop);
    socket.on("notification:new", onNotification);

    const pingTimer = setInterval(() => {
      if (socket.connected) socket.emit("presence:ping");
    }, PRESENCE_PING_INTERVAL_MS);

    return () => {
      clearInterval(pingTimer);
      socket.off("connect", onConnect);
      socket.off("message:new", onNewMessage);
      socket.off("message:edited", onEditedMessage);
      socket.off("message:deleted", onDeletedMessage);
      socket.off("message:reaction", onReaction);
      socket.off("presence:online", onPresenceOnline);
      socket.off("presence:offline", onPresenceOffline);
      socket.off("typing:start", onTypingStart);
      socket.off("typing:stop", onTypingStop);
      socket.off("notification:new", onNotification);
    };
  }, [
    currentUser?._id,
    addIncomingMessage,
    updateMessageInPlace,
    setUserOnline,
    setUserOffline,
    setUserTyping,
    incrementUnread,
    touchConversationPreview,
    addNotification,
    loadConversations,
    syncMissedMessages,
  ]);
};