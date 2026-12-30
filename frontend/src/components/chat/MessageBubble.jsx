import { useState, useEffect, useRef } from "react";
import { MoreHorizontal, Pin, Star, Reply, Forward, Trash2, Edit2 } from "lucide-react";
import { formatMessageTime } from "../../utils/dateUtils";
import { API_URL } from "../../constants/config";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

export default function MessageBubble({
  message,
  isOwn,
  currentUserId,
  onReact,
  onEdit,
  onDelete,
  onReply,
  onForward,
  onTogglePin,
  onToggleStar,
}) {
  const [showMenu, setShowMenu] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [reactionsBelow, setReactionsBelow] = useState(false);
  const containerRef = useRef(null);

  const handleReactionToggle = () => {
    if (!showReactions && containerRef.current) {
      // Near the top of the list the upward picker would be clipped by the
      // scroll container / hidden behind the header — flip it below instead.
      const rect = containerRef.current.getBoundingClientRect();
      setReactionsBelow(rect.top < 120);
    }
    setShowReactions((v) => !v);
  };

  useEffect(() => {
    if (!showMenu && !showReactions) return;
    const closeMenus = () => {
      setShowMenu(false);
      setShowReactions(false);
    };
    const handlePointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) closeMenus();
    };
    const handleKeyDown = (e) => {
      if (e.key === "Escape") closeMenus();
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showMenu, showReactions]);

  if (message.isDeletedForEveryone) {
    return (
      <div className={`flex ${isOwn ? "justify-end" : "justify-start"} px-4 py-1 animate-fade-in`}>
        <div className="bg-app-bubble-in dark:bg-app-bubble-in-dark text-app-muted dark:text-app-muted-dark italic text-xs px-4 py-2 rounded-lg max-w-xs shadow-sm">
          🚫 This message was deleted
        </div>
      </div>
    );
  }

  const isStarred = message.isStarredBy?.includes(currentUserId);

  return (
    <div
      ref={containerRef}
      className={`group flex ${isOwn ? "justify-end" : "justify-start"} px-4 py-1 animate-fade-in`}
      onMouseLeave={() => setShowReactions(false)}
    >
      <div className={`relative max-w-md ${isOwn ? "items-end" : "items-start"} flex flex-col`}>
        {message.replyTo && (
          <div className={`border-l-2 px-3 py-1.5 rounded-md mb-1 text-xs max-w-full truncate ${isOwn ? "bg-black/15 border-white/50 text-white/80" : "bg-app-accent/10 border-app-accent text-app-muted dark:text-app-muted-dark"}`}>
            {message.replyTo.text || "Attachment"}
          </div>
        )}

        {message.forwardedFrom?.message && (
          <p className="text-xs text-gray-400 dark:text-gray-500 italic mb-0.5 flex items-center gap-1">
            <Forward size={10} /> Forwarded
          </p>
        )}

        <div className="flex items-end gap-1">
          {!isOwn && (
            <button
              onClick={handleReactionToggle}
              className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-opacity"
            >
              <MoreHorizontal size={14} />
            </button>
          )}

          <div
            className={`relative px-3 py-1.5 rounded-lg text-sm whitespace-pre-wrap break-words shadow-sm ${
              isOwn
                ? "bg-app-bubble-out dark:bg-app-bubble-out-dark text-white bubble-tail-out"
                : "bg-app-bubble-in dark:bg-app-bubble-in-dark text-app-text dark:text-app-text-dark bubble-tail-in"
            }`}
          >
            {message.media?.length > 0 && (
              <div className="mb-1 space-y-1">
                {message.media.map((m, i) =>
                  m.type === "image" ? (
                    <img key={i} src={m.url} alt={m.fileName} className="rounded-lg max-h-64 object-cover" />
                  ) : m.type === "video" ? (
                    <video key={i} src={m.url} controls className="rounded-lg max-h-64" />
                  ) : m.type === "voice_note" || m.type === "audio" ? (
                    <audio key={i} src={m.url} controls className="w-56" />
                  ) : (
                    <a
                      key={i}
                      href={m.type === "document" ? `${API_URL}/messages/media/${message._id}/${i}` : m.url}
                      target="_blank"
                      rel="noreferrer"
                      className={`underline text-xs block ${isOwn ? "text-white" : "text-app-accent-hover dark:text-app-accent-link"}`}
                    >
                      📄 {m.fileName || "Document"}
                    </a>
                  )
                )}
              </div>
            )}

            {message.text && <p>{message.text}</p>}

            <div className={`flex items-center gap-1 mt-0.5 ${isOwn ? "text-white/70" : "text-app-muted dark:text-app-muted-dark"}`}>
              <span className="text-[10px]">{formatMessageTime(message.createdAt)}</span>
              {message.isEdited && <span className="text-[10px] italic">edited</span>}
              {message.isPinned && <Pin size={10} />}
            </div>
          </div>

          {isOwn && (
            <button
              onClick={() => setShowMenu((v) => !v)}
              className="opacity-0 group-hover:opacity-100 p-1 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-opacity"
            >
              <MoreHorizontal size={14} />
            </button>
          )}
        </div>

        {message.reactions?.length > 0 && (
          <div className="flex gap-0.5 mt-0.5 ml-1">
            {Object.entries(
              message.reactions.reduce((acc, r) => {
                acc[r.emoji] = (acc[r.emoji] || 0) + 1;
                return acc;
              }, {})
            ).map(([emoji, count]) => (
              <span key={emoji} className="text-xs bg-app-panel dark:bg-app-bubble-in-dark border border-app-border dark:border-app-border-dark rounded-full px-1.5 py-0.5 animate-fade-in shadow-sm">
                {emoji} {count > 1 && count}
              </span>
            ))}
          </div>
        )}

        {showReactions && (
          <div
            className={`absolute ${reactionsBelow ? "top-full mt-1" : "-top-9"} bg-app-panel dark:bg-app-header-dark shadow-lg border border-app-border dark:border-app-border-dark rounded-full px-2 py-1 flex gap-1 z-10 animate-fade-in`}
          >
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                onClick={() => {
                  onReact(message._id, emoji);
                  setShowReactions(false);
                }}
                className="hover:scale-125 transition-transform"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {showMenu && (
          <div className="absolute top-6 right-0 bg-app-panel dark:bg-app-header-dark shadow-lg border border-app-border dark:border-app-border-dark rounded-lg py-1 z-10 text-xs w-36 animate-fade-in">
            <button onClick={() => { onReply(message); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
              <Reply size={13} /> Reply
            </button>
            <button onClick={() => { onForward(message); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
              <Forward size={13} /> Forward
            </button>
            <button onClick={() => { onTogglePin(message._id); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
              <Pin size={13} /> {message.isPinned ? "Unpin" : "Pin"}
            </button>
            <button onClick={() => { onToggleStar(message._id); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
              <Star size={13} /> {isStarred ? "Unstar" : "Star"}
            </button>
            {isOwn && (
              <button onClick={() => { onEdit(message); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
                <Edit2 size={13} /> Edit
              </button>
            )}
            <button onClick={() => { onDelete(message._id, "me"); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left text-app-text dark:text-app-text-dark">
              <Trash2 size={13} /> Delete for me
            </button>
            {isOwn && (
              <button onClick={() => { onDelete(message._id, "everyone"); setShowMenu(false); }} className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-700 text-left text-red-500">
                <Trash2 size={13} /> Delete for everyone
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
