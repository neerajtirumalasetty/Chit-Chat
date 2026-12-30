import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { BellOff, CheckCheck, X } from "lucide-react";
import { useChatStore } from "../../store/chatStore";
import Avatar from "../common/Avatar";
import { formatConversationTimestamp } from "../../utils/dateUtils";

// Human-readable fallbacks for live socket notifications, whose sender/
// conversation fields are raw ids until the list is refreshed from the API.
const typeLabel = {
  message: "sent you a message",
  mention: "mentioned you",
  group_invite: "invited you to a group",
  group_add: "added you to a group",
  call_missed: "called you",
};

export default function NotificationsMenu({ onClose }) {
  const navigate = useNavigate();
  const notifications = useChatStore((s) => s.notifications);
  const unreadNotificationCount = useChatStore((s) => s.unreadNotificationCount);
  const loadNotifications = useChatStore((s) => s.loadNotifications);
  const markNotificationRead = useChatStore((s) => s.markNotificationRead);
  const markAllNotificationsRead = useChatStore((s) => s.markAllNotificationsRead);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const handleClick = (n) => {
    // REST results have populated sender/conversation objects; live socket
    // results have raw ids — handle both shapes.
    const conversationId = n.conversation?._id || n.conversation;
    if (!n.isRead) markNotificationRead(n._id);
    if (conversationId) {
      onClose();
      navigate(`/chat/${conversationId}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50" onClick={onClose}>
      <div
        className="absolute top-14 right-2 sm:right-4 w-[calc(100vw-1rem)] max-w-sm bg-app-panel dark:bg-app-panel-dark rounded-2xl shadow-xl border border-app-border dark:border-app-border-dark overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-app-border dark:border-app-border-dark">
          <h2 className="font-semibold text-app-text dark:text-app-text-dark text-sm">
            Notifications
          </h2>
          <div className="flex items-center gap-1">
            {unreadNotificationCount > 0 && (
              <button
                onClick={markAllNotificationsRead}
                className="p-1.5 rounded-full text-app-muted hover:text-app-accent hover:bg-app-hover dark:hover:bg-app-hover-dark"
                title="Mark all read"
              >
                <CheckCheck size={16} />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-full text-app-muted hover:text-app-text dark:hover:text-app-text-dark hover:bg-app-hover dark:hover:bg-app-hover-dark"
              title="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-app-muted dark:text-app-muted-dark">
              <BellOff size={28} className="mb-2" />
              <p className="text-sm">You&apos;re all caught up</p>
            </div>
          ) : (
            notifications.map((n) => (
              <button
                key={n._id}
                onClick={() => handleClick(n)}
                className={`w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-app-hover dark:hover:bg-app-hover-dark transition-colors ${
                  n.isRead ? "" : "bg-app-accent/5 dark:bg-app-accent/10"
                }`}
              >
                <Avatar src={n.sender?.profilePic} name={n.sender?.fullName} size={36} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-app-text dark:text-app-text-dark truncate">
                      {n.sender?.fullName || typeLabel[n.type] || "Notification"}
                    </p>
                    <span className="text-xs text-app-muted dark:text-app-muted-dark flex-shrink-0">
                      {formatConversationTimestamp(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-app-muted dark:text-app-muted-dark truncate mt-0.5">
                    {n.text || typeLabel[n.type] || ""}
                  </p>
                </div>
                {!n.isRead && (
                  <span className="w-2 h-2 rounded-full bg-app-accent flex-shrink-0 mt-1.5" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}