import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Edit, LogOut, Settings, Moon, Sun, Bell } from "lucide-react";
import { useChatStore } from "../../store/chatStore";
import { useAuthStore } from "../../store/authStore";
import { useThemeStore } from "../../store/themeStore";
import Avatar from "../common/Avatar";
import { ConversationSkeleton } from "../common/Skeletons";
import { formatConversationTimestamp } from "../../utils/dateUtils";
import NewChatModal from "./NewChatModal";
import NotificationsMenu from "./NotificationsMenu";

const getConversationDisplay = (conversation, currentUserId) => {
  if (conversation.isGroup) {
    return { name: conversation.groupName, avatar: conversation.groupAvatar, isOnline: undefined };
  }
  const other = conversation.participants.find((p) => p._id !== currentUserId);
  return { name: other?.fullName || "Unknown", avatar: other?.profilePic, otherUser: other };
};

export default function Sidebar() {
  const navigate = useNavigate();
  const { conversationId: activeId } = useParams();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const conversations = useChatStore((s) => s.conversations);
  const isLoading = useChatStore((s) => s.isLoadingConversations);
  const conversationsError = useChatStore((s) => s.conversationsError);
  const loadConversations = useChatStore((s) => s.loadConversations);
  const onlineUserIds = useChatStore((s) => s.onlineUserIds);
  const unreadNotificationCount = useChatStore((s) => s.unreadNotificationCount);
  const { theme, toggleTheme } = useThemeStore();
  const [showNewChat, setShowNewChat] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="w-full h-full flex flex-col bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 transition-theme">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <Avatar src={user?.profilePic} name={user?.fullName} size={36} />
          <span className="font-semibold text-gray-900 dark:text-gray-100 text-sm">{user?.fullName}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowNotifications(true)}
            className="relative p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
            title="Notifications"
          >
            <Bell size={18} />
            {unreadNotificationCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[16px] h-4 px-0.5 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-semibold leading-none">
                {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
              </span>
            )}
          </button>
          <button
            onClick={toggleTheme}
            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            onClick={() => setShowNewChat(true)}
            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
            title="New conversation"
          >
            <Edit size={18} />
          </button>
          <button
            onClick={() => navigate("/settings")}
            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
            title="Settings"
          >
            <Settings size={18} />
          </button>
          <button
            onClick={handleLogout}
            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
            title="Log out"
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto">
        {isLoading && (
          <>
            <ConversationSkeleton />
            <ConversationSkeleton />
            <ConversationSkeleton />
          </>
        )}

        {!isLoading && conversationsError && conversations.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 text-gray-400 dark:text-gray-500">
            <p className="text-sm">Couldn&apos;t load conversations.</p>
            <button
              onClick={loadConversations}
              className="mt-2 px-4 py-1.5 rounded-full bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !conversationsError && conversations.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 text-gray-400 dark:text-gray-500">
            <p className="text-sm">No conversations yet.</p>
            <p className="text-xs mt-1">Tap the pencil icon to start one.</p>
          </div>
        )}

        {conversations.map((conv) => {
          const { name, avatar, otherUser } = getConversationDisplay(conv, user?._id);
          const isOnline = otherUser ? onlineUserIds.has(otherUser._id) : undefined;
          const isMuted = conv.mySettings?.mutedUntil && new Date(conv.mySettings.mutedUntil) > new Date();
          const unreadCount = conv.mySettings?.unreadCount || 0;

          return (
            <button
              key={conv._id}
              onClick={() => navigate(`/chat/${conv._id}`)}
              className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${
                activeId === conv._id ? "bg-indigo-50 dark:bg-indigo-950/40" : ""
              }`}
            >
              <Avatar src={avatar} name={name} size={48} isOnline={isOnline} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <p className={`text-sm truncate ${unreadCount > 0 ? "font-semibold text-gray-900 dark:text-gray-100" : "font-medium text-gray-900 dark:text-gray-100"}`}>{name}</p>
                  <span className="flex items-center flex-shrink-0 ml-2">
                    {conv.lastMessageAt && (
                      <span className="text-xs text-gray-400 dark:text-gray-500">
                        {formatConversationTimestamp(conv.lastMessageAt)}
                      </span>
                    )}
                    {unreadCount > 0 && (
                      <span className="ml-2 min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full bg-indigo-600 text-white text-xs font-medium">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate flex items-center gap-1">
                  {isMuted && <span>🔇</span>}
                  {conv.lastMessage?.isDeletedForEveryone
                    ? "This message was deleted"
                    : conv.lastMessage?.text || (conv.lastMessage?.media?.length ? "📎 Attachment" : "No messages yet")}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {showNewChat && <NewChatModal onClose={() => setShowNewChat(false)} />}
      {showNotifications && (
        <NotificationsMenu onClose={() => setShowNotifications(false)} />
      )}
    </div>
  );
}
