import { useRef, useState } from "react";
import { Paperclip, Send, Smile, X } from "lucide-react";
import { getSocket } from "../../services/socket";
import EmojiPicker from "./EmojiPicker";

export default function MessageInput({ conversationId, onSend, replyingTo, onCancelReply }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const fileInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const textareaRef = useRef(null);

  const emitTyping = (isTyping) => {
    const socket = getSocket();
    if (!socket) return;
    socket.emit(isTyping ? "typing:start" : "typing:stop", { conversationId });
  };

  const handleTextChange = (e) => {
    setText(e.target.value);
    emitTyping(true);
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => emitTyping(false), 2000);
  };

  const handleEmojiSelect = (emoji) => {
    setText((prev) => prev + emoji);
    textareaRef.current?.focus();
  };

  const handleFileSelect = (e) => {
    const selected = Array.from(e.target.files || []);
    setFiles((prev) => [...prev, ...selected].slice(0, 5));
  };

  const removeFile = (index) => setFiles((prev) => prev.filter((_, i) => i !== index));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!text.trim() && files.length === 0) return;

    onSend({ text: text.trim(), files, replyTo: replyingTo?._id });
    setText("");
    setFiles([]);
    setShowEmojiPicker(false);
    clearTimeout(typingTimeoutRef.current);
    emitTyping(false);
  };

  return (
    <div className="bg-app-header dark:bg-app-header-dark transition-theme relative">
      {replyingTo && (
        <div className="flex items-center justify-between mx-4 mt-2 px-3 py-2 bg-app-panel dark:bg-app-input-dark border-l-4 border-app-accent rounded-md animate-fade-in">
          <div className="text-xs text-app-muted dark:text-app-muted-dark truncate">
            Replying to: <span className="text-app-text dark:text-app-text-dark font-medium">{replyingTo.text || "Attachment"}</span>
          </div>
          <button onClick={onCancelReply} className="text-app-muted hover:text-app-text dark:hover:text-app-text-dark ml-2">
            <X size={14} />
          </button>
        </div>
      )}

      {files.length > 0 && (
        <div className="flex gap-2 px-4 pt-2 flex-wrap">
          {files.map((file, i) => (
            <div key={i} className="relative bg-app-panel dark:bg-app-input-dark rounded-lg px-2 py-1 text-xs flex items-center gap-1 text-app-text dark:text-app-text-dark animate-fade-in shadow-sm">
              {file.name.length > 18 ? file.name.slice(0, 18) + "…" : file.name}
              <button onClick={() => removeFile(i)} className="text-app-muted hover:text-app-text dark:hover:text-app-text-dark">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-end gap-2 px-4 py-3 relative">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="p-2 text-app-muted dark:text-app-muted-dark hover:text-app-text dark:hover:text-app-text-dark rounded-full transition-colors"
        >
          <Paperclip size={20} />
        </button>
        <input ref={fileInputRef} type="file" multiple hidden onChange={handleFileSelect} />

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowEmojiPicker((v) => !v)}
            className="p-2 text-app-muted dark:text-app-muted-dark hover:text-app-text dark:hover:text-app-text-dark rounded-full transition-colors"
          >
            <Smile size={20} />
          </button>
          {showEmojiPicker && (
            <EmojiPicker onSelect={handleEmojiSelect} onClose={() => setShowEmojiPicker(false)} />
          )}
        </div>

        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleTextChange}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="Type a message..."
          rows={1}
          className="flex-1 resize-none px-4 py-2.5 bg-app-panel dark:bg-app-input-dark text-app-text dark:text-app-text-dark placeholder-app-muted dark:placeholder-app-muted-dark rounded-2xl text-sm outline-none focus:ring-2 focus:ring-app-accent/50 max-h-32 shadow-sm"
        />

        <button
          type="submit"
          disabled={!text.trim() && files.length === 0}
          className="p-2.5 bg-app-accent text-white rounded-full hover:bg-app-accent-hover disabled:opacity-40 transition-colors shadow-sm"
        >
          <Send size={18} />
        </button>
      </form>
    </div>
  );
}
