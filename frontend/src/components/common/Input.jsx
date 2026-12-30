export default function Input({ label, error, className = "", ...props }) {
  return (
    <div className="w-full">
      {label && <label className="block text-sm font-medium text-wa-text dark:text-wa-text-dark mb-1">{label}</label>}
      <input
        className={`w-full px-3 py-2 border rounded-lg text-sm outline-none transition-colors bg-wa-panel dark:bg-wa-input-dark text-wa-text dark:text-wa-text-dark placeholder-wa-muted dark:placeholder-wa-muted-dark focus:ring-2 focus:ring-wa-green/50 focus:border-transparent ${
          error ? "border-red-400" : "border-wa-border dark:border-wa-border-dark"
        } ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
}
