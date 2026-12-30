export default function Input({ label, error, className = "", ...props }) {
  return (
    <div className="w-full">
      {label && <label className="block text-sm font-medium text-app-text dark:text-app-text-dark mb-1">{label}</label>}
      <input
        className={`w-full px-3 py-2 border rounded-lg text-sm outline-none transition-colors bg-app-panel dark:bg-app-input-dark text-app-text dark:text-app-text-dark placeholder-app-muted dark:placeholder-app-muted-dark focus:ring-2 focus:ring-app-accent/50 focus:border-transparent ${
          error ? "border-red-400" : "border-app-border dark:border-app-border-dark"
        } ${className}`}
        {...props}
      />
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
}
