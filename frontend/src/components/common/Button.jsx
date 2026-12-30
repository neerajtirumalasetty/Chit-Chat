const VARIANTS = {
  primary: "bg-wa-green hover:bg-wa-green-dark text-white",
  secondary: "bg-wa-header hover:bg-wa-selected dark:bg-wa-input-dark dark:hover:bg-wa-selected-dark text-wa-text dark:text-wa-text-dark",
  ghost: "hover:bg-wa-hover dark:hover:bg-wa-hover-dark text-wa-text dark:text-wa-text-dark",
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
