const VARIANTS = {
  primary: "bg-app-accent hover:bg-app-accent-hover text-white",
  secondary: "bg-app-header hover:bg-app-selected dark:bg-app-input-dark dark:hover:bg-app-selected-dark text-app-text dark:text-app-text-dark",
  ghost: "hover:bg-app-hover dark:hover:bg-app-hover-dark text-app-text dark:text-app-text-dark",
  danger: "bg-red-600 hover:bg-red-700 text-white",
};

export default function Button({
  children,
  variant = "primary",
  isLoading = false,
  className = "",
  disabled,
  ...props
}) {
  return (
    <button
      disabled={disabled || isLoading}
      className={`px-4 py-2 rounded-lg font-medium text-sm transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${VARIANTS[variant]} ${className}`}
      {...props}
    >
      {isLoading && (
        <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
      )}
      {children}
    </button>
  );
}
