export default function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 px-4 py-2 animate-fade-in">
      <div className="flex gap-1 bg-app-bubble-in dark:bg-app-bubble-in-dark rounded-full px-3 py-2 shadow-sm">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="w-1.5 h-1.5 bg-app-muted dark:bg-app-muted-dark rounded-full animate-bounce"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
    </div>
  );
}
