import { createContext, ReactNode, useContext, useEffect, useState } from "react";

type Theme = "light" | "dark";
type Ctx = { theme: Theme; toggle: () => void };

const ThemeCtx = createContext<Ctx>(null!);
export const useTheme = () => useContext(ThemeCtx);

function initial(): Theme {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch { /* abaikan */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    try { localStorage.setItem("theme", theme); } catch { /* abaikan */ }
  }, [theme]);
  return <ThemeCtx.Provider value={{ theme, toggle: () => { const root = document.documentElement; root.classList.add("theme-fade"); window.setTimeout(() => root.classList.remove("theme-fade"), 450); setTheme((t) => (t === "dark" ? "light" : "dark")); } }}>{children}</ThemeCtx.Provider>;
}
