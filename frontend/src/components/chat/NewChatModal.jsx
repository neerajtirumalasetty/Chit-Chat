import { useState } from "react";
import { Search, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { userService } from "../../services/userService";
import { conversationService } from "../../services/conversationService";
import { useChatStore } from "../../store/chatStore";
import Avatar from "../common/Avatar";

export default function NewChatModal({ onClose }) {
  const navigate = useNavigate();
  const upsertConversation = useChatStore((s) => s.upsertConversation);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

  let debounceTimer;
  const handleSearch = (value) => {
    setQuery(value);
    clearTimeout(debounceTimer);
    if (!value.trim()) {
      setResults([]);
      return;
    }
    debounceTimer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const { users } = await userService.search(value);
        setResults(users);
      } finally {
        setIsSearching(false);
      }
    }, 300);
  };

  const startChat = async (userId) => {
    const { conversation } = await conversationService.createOrGetDirect(userId);
    upsertConversation(conversation);
    onClose();
    navigate(`/chat/${conversation._id}`);
  };

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 px-4 animate-fade-in" onClick={onClose}>
      <div
        className="bg-app-panel dark:bg-app-panel-dark rounded-2xl shadow-xl w-full max-w-sm overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-app-border dark:border-app-border-dark">
          <h2 className="font-semibold text-app-text dark:text-app-text-dark">New conversation</h2>
          <button onClick={onClose} className="text-app-muted hover:text-app-text dark:hover:text-app-text-dark">
            <X size={20} />
          </button>
        </div>

        <div className="p-4">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-muted dark:text-app-muted-dark" />
            <input
              autoFocus
              value={query}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search by name or username"
              className="w-full pl-9 pr-3 py-2 border border-app-border dark:border-app-border-dark bg-app-header dark:bg-app-input-dark text-app-text dark:text-app-text-dark placeholder-app-muted dark:placeholder-app-muted-dark rounded-lg text-sm outline-none focus:ring-2 focus:ring-app-accent/50"
            />
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto">
          {isSearching && <p className="text-center text-sm text-app-muted dark:text-app-muted-dark py-4">Searching...</p>}
          {!isSearching && query && results.length === 0 && (
            <p className="text-center text-sm text-app-muted dark:text-app-muted-dark py-4">No users found</p>
          )}
          {results.map((user) => (
            <button
              key={user._id}
              onClick={() => startChat(user._id)}
              className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-app-hover dark:hover:bg-app-hover-dark text-left"
            >
              <Avatar src={user.profilePic} name={user.fullName} size={36} />
              <div>
                <p className="text-sm font-medium text-app-text dark:text-app-text-dark">{user.fullName}</p>
                <p className="text-xs text-app-muted dark:text-app-muted-dark">@{user.username}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
