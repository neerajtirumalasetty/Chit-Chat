import { create } from "zustand";

const getInitialTheme = () => {
  const stored = localStorage.getItem("theme");
  if (stored === "dark" || stored === "light") return stored;
  // Dark-first product identity: first visit defaults to dark, user can toggle
  return "dark";
};

const applyThemeClass = (theme) => {
  document.documentElement.classList.toggle("dark", theme === "dark");
};

const initial = getInitialTheme();
applyThemeClass(initial);

export const useThemeStore = create((set, get) => ({
  theme: initial,

  toggleTheme: () => {
    const next = get().theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", next);
    applyThemeClass(next);
    set({ theme: next });
  },
}));
