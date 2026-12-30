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
    <div className="w-full h-full flex flex-col bg-app-panel dark:bg-app-panel-dark border-r border-app-border dark:border-app-border-dark transition-theme">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-app-border dark:border-app-border-dark">
        <div className="flex items-center gap-2">
          <Avatar src={user?.profilePic} name={user?.fullName} size={36} />
          <span className="font-semibold text-app-text dark:text-app-text-dark text-sm">{user?.fullName}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowNotifications(true)}
            className="relative p-2 rounded-full hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-muted dark:text-app-muted-dark"
            title="Notifications"
          >
            <Bell size={18} />
            {unreadNotificationCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[16px] h-4 px-0.5 flex items-center justify-center rounded-full bg-app-accent text-white text-[10px] font-semibold leading-none">
                {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
              </span>
            )}
          </button>
          <button
            onClick={toggleTheme}
            className="p-2 rounded-full hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-muted dark:text-app-muted-dark"
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            onClick={() => setShowNewChat(true)}
            className="p-2 rounded-full hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-muted dark:text-app-muted-dark"
            title="New conversation"
          >
            <Edit size={18} />
          </button>
          <button
            onClick={() => navigate("/settings")}
            className="p-2 rounded-full hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-muted dark:text-app-muted-dark"
            title="Settings"
          >
            <Settings size={18} />
          </button>
          <button
            onClick={handleLogout}
            className="p-2 rounded-full hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-muted dark:text-app-muted-dark"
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
          <div className="flex flex-col items-center justify-center h-full text-center px-6 text-app-muted dark:text-app-muted-dark">
            <p className="text-sm">Couldn&apos;t load conversations.</p>
            <button
              onClick={loadConversations}
              className="mt-2 px-4 py-1.5 rounded-full bg-app-accent text-white text-xs font-medium hover:bg-app-accent-hover transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !conversationsError && conversations.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6 text-app-muted dark:text-app-muted-dark">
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
              className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-app-hover dark:hover:bg-app-hover-dark transition-colors ${
                activeId === conv._id ? "bg-app-selected dark:bg-app-selected-dark" : ""
              }`}
            >
              <Avatar src={avatar} name={name} size={48} isOnline={isOnline} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <p className={`text-sm truncate ${unreadCount > 0 ? "font-semibold text-app-text dark:text-app-text-dark" : "font-medium text-app-text dark:text-app-text-dark"}`}>{name}</p>
                  <span className="flex items-center flex-shrink-0 ml-2">
                    {conv.lastMessageAt && (
                      <span className={`text-xs ${unreadCount > 0 ? "text-app-accent font-medium" : "text-app-muted dark:text-app-muted-dark"}`}>
                        {formatConversationTimestamp(conv.lastMessageAt)}
                      </span>
                    )}
                    {unreadCount > 0 && (
                      <span className="ml-2 min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full bg-app-accent text-white text-xs font-medium">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </span>
                </div>
                <p className="text-xs text-app-muted dark:text-app-muted-dark truncate flex items-center gap-1">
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
