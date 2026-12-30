import { MessageCircle } from "lucide-react";

export default function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center px-6 wa-chat-pattern transition-theme">
      <div className="w-16 h-16 rounded-full bg-wa-green/15 flex items-center justify-center mb-4">
        <MessageCircle className="text-wa-green" size={28} />
      </div>
      <h2 className="text-wa-text dark:text-wa-text-dark font-medium">Select a conversation</h2>
      <p className="text-sm text-wa-muted dark:text-wa-muted-dark mt-1">Choose a chat from the sidebar, or start a new one.</p>
    </div>
  );
}
