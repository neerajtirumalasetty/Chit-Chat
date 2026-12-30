import { create } from "zustand";
import { conversationService } from "../services/conversationService";
import { messageService } from "../services/messageService";
import { notificationService } from "../services/notificationService";

export const useChatStore = create((set, get) => ({
  conversations: [],
  activeConversationId: null,
  // messages keyed by conversationId so switching chats doesn't lose scroll/history
  messagesByConversation: {},
  hasMoreByConversation: {},
  onlineUserIds: new Set(),
  typingByConversation: {}, // { [conversationId]: Set<userId> }
  isLoadingConversations: false,
  isLoadingMessages: false,
  conversationsError: false,

  // ---------- Conversations ----------
  // Retries 3x with backoff: on Render's free tier the first request after
  // idle often hits a cold start (or a 502 from the proxy), and a single
  // failed list load used to leave the sidebar empty forever.
  loadConversations: async () => {
    set({ isLoadingConversations: true, conversationsError: false });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const { conversations } = await conversationService.getMyConversations();
        set({
          conversations,
          isLoadingConversations: false,
          conversationsError: false,
        });
        return;
      } catch {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt * 1000));
        }
      }
    }
    set({ isLoadingConversations: false, conversationsError: true });
  },

  setActiveConversation: (id) => set({ activeConversationId: id }),

  upsertConversation: (conversation) =>
    set((state) => {
      const exists = state.conversations.some(
        (c) => c._id === conversation._id,
      );
      const next = exists
        ? state.conversations.map((c) =>
            c._id === conversation._id ? conversation : c,
          )
        : [conversation, ...state.conversations];
      // keep most-recently-active conversation at the top
      next.sort(
        (a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt),
      );
      return { conversations: next };
    }),

  // ---------- Unread badges ----------
  // The authoritative count lives on the server (conversation.mySettings.
  // unreadCount); these actions keep the local copy in sync as messages
  // arrive or chats get opened, so the sidebar updates without a reload.

  incrementUnread: (conversationId) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c._id === conversationId
          ? {
              ...c,
              mySettings: {
                ...c.mySettings,
                unreadCount: (c.mySettings?.unreadCount || 0) + 1,
              },
            }
          : c,
      ),
    })),

  clearUnread: (conversationId) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c._id === conversationId
          ? { ...c, mySettings: { ...c.mySettings, unreadCount: 0 } }
          : c,
      ),
    })),

  // Keeps the sidebar preview live: when a message arrives for a chat we're
  // not looking at, update its lastMessage/lastMessageAt and re-sort so the
  // most recent chat floats to the top — without refetching the whole list.
  touchConversationPreview: (conversationId, message) =>
    set((state) => {
      const conversations = state.conversations.map((c) =>
        c._id === conversationId
          ? { ...c, lastMessage: message, lastMessageAt: message.createdAt }
          : c,
      );
      conversations.sort(
        (a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt),
      );
      return { conversations };
    }),

  // ---------- Messages ----------
  loadMessages: async (conversationId, { before } = {}) => {
    set({ isLoadingMessages: true });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const { messages, hasMore } = await messageService.getMessages(
          conversationId,
          { before },
        );
        set((state) => {
          const existing = state.messagesByConversation[conversationId] || [];
          const combined = before ? [...messages, ...existing] : messages;
          return {
            messagesByConversation: {
              ...state.messagesByConversation,
              [conversationId]: combined,
            },
            hasMoreByConversation: {
              ...state.hasMoreByConversation,
              [conversationId]: hasMore,
            },
            isLoadingMessages: false,
          };
        });
        return;
      } catch {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt * 1000));
        }
      }
    }
    set({ isLoadingMessages: false });
  },

  // Called on socket reconnect: fetch whatever arrived while we were
  // disconnected. Uses the server's "after" cursor, paging forward from the
  // last message we hold until caught up (capped at 3 pages — if more
  // accumulated than that, the next normal chat open reloads anyway).
  syncMissedMessages: async (conversationId) => {
    if (!conversationId) return;
    try {
      const existing = get().messagesByConversation[conversationId] || [];
      if (existing.length === 0) {
        await get().loadMessages(conversationId);
        return;
      }

      let cursor = existing[existing.length - 1]._id;
      for (let page = 0; page < 3; page += 1) {
        const { messages } = await messageService.getMessages(conversationId, {
          after: cursor,
          limit: 100,
        });
        if (messages.length === 0) break;
        // addIncomingMessage dedupes by _id and reconciles optimistic sends,
        // so overlapping arrivals from the socket are harmless.
        messages.forEach((message) => get().addIncomingMessage(message));
        cursor = messages[messages.length - 1]._id;
        if (messages.length < 100) break;
      }
    } catch {
      // Best-effort: the normal load on chat open is the source of truth.
    }
  },

  // Called by the socket listener when a "message:new" event arrives (from
  // anyone, including our own other-tab sends) — appends if not already present.
  addIncomingMessage: (message) =>
  set((state) => {
    const convId = message.conversation;
    const existing = state.messagesByConversation[convId] || [];

    if (existing.some((m) => m._id === message._id)) {
      return {};
    }

    // Replace matching optimistic message
    const optimistic = existing.find(
      (m) =>
        m.isOptimistic &&
        m.clientId &&
        m.clientId === message.clientId
    );

    if (optimistic) {
      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [convId]: existing.map((m) =>
            m._id === optimistic._id ? message : m
          ),
        },
      };
    }

    return {
      messagesByConversation: {
        ...state.messagesByConversation,
        [convId]: [...existing, message],
      },
    };
  }),

  // Optimistic UI: add a locally-constructed message immediately, before the
  // server confirms it, so the UI never feels like it's waiting on the network.
  addOptimisticMessage: (conversationId, optimisticMessage) =>
    set((state) => ({
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationId]: [
          ...(state.messagesByConversation[conversationId] || []),
          optimisticMessage,
        ],
      },
    })),


  reconcileOptimisticMessage: (conversationId, tempId, realMessage) =>
  set((state) => {
    const existing = state.messagesByConversation[conversationId] || [];

    if (existing.some((m) => m._id === realMessage._id)) {
      return {};
    }

    return {
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationId]: existing.map((m) =>
          m._id === tempId ? realMessage : m
        ),
      },
    };
  }),

  removeOptimisticMessage: (conversationId, tempId) =>
    set((state) => ({
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationId]: (
          state.messagesByConversation[conversationId] || []
        ).filter((m) => m._id !== tempId),
      },
    })),

  updateMessageInPlace: (conversationId, messageId, updates) =>
    set((state) => ({
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationId]: (
          state.messagesByConversation[conversationId] || []
        ).map((m) => (m._id === messageId ? { ...m, ...updates } : m)),
      },
    })),

  setUserOnline: (userId) =>
    set((state) => ({
      onlineUserIds: new Set(state.onlineUserIds).add(userId),
    })),

  setUserOffline: (userId) =>
    set((state) => {
      const next = new Set(state.onlineUserIds);
      next.delete(userId);
      return { onlineUserIds: next };
    }),

  setUserTyping: (conversationId, userId, isTyping) =>
    set((state) => {
      const current = new Set(state.typingByConversation[conversationId] || []);
      if (isTyping) {
        current.add(userId);
      } else {
        current.delete(userId);
      }
      return {
        typingByConversation: {
          ...state.typingByConversation,
          [conversationId]: current,
        },
      };
    }),

  // ---------- Notifications (the bell menu) ----------
  notifications: [],
  unreadNotificationCount: 0,

  loadNotifications: async () => {
    try {
      const { notifications, unreadCount } = await notificationService.getAll();
      set({ notifications, unreadNotificationCount: unreadCount });
    } catch {
      // Non-critical — the bell just keeps showing the last known state.
    }
  },

  // Fired by the "notification:new" socket event (the server queues one per
  // message recipient, so this arrives live even when the chat is closed).
  addNotification: (notification) =>
    set((state) => ({
      notifications: [notification, ...state.notifications],
      unreadNotificationCount: state.unreadNotificationCount + 1,
    })),

  markNotificationRead: async (id) => {
    try {
      await notificationService.markRead(id);
      set((state) => ({
        notifications: state.notifications.map((n) =>
          n._id === id ? { ...n, isRead: true } : n,
        ),
        unreadNotificationCount: Math.max(0, state.unreadNotificationCount - 1),
      }));
    } catch {
      // leave local state untouched on failure — it re-syncs on next load
    }
  },

  markAllNotificationsRead: async () => {
    try {
      await notificationService.markAllRead();
      set((state) => ({
        notifications: state.notifications.map((n) => ({ ...n, isRead: true })),
        unreadNotificationCount: 0,
      }));
    } catch {
      // ignore
    }
  },
}));
