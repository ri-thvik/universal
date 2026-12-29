'use client';

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  resolved: Theme;
  setTheme: (theme: Theme) => void;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const STORAGE_KEY = 'umd-theme';
const EVENT = 'umd-theme-change';

/**
 * The theme lives outside React (localStorage + a class on <html>), so it is
 * read through useSyncExternalStore instead of mirroring it into component
 * state. That avoids hydration mismatches and cascading renders.
 */
const themeStore = {
  listeners: new Set<() => void>(),
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    window.addEventListener(EVENT, listener);
    window.addEventListener('storage', listener);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener(EVENT, listener);
      window.removeEventListener('storage', listener);
    };
  },
  /** The DOM class is the single source of truth once mounted. */
  getSnapshot(): Theme {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  },
  /** Rendered on the server, where no DOM exists yet. */
  getServerSnapshot(): Theme {
    return 'dark';
  },
  apply(theme: Theme) {
    const dark = theme === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Storage disabled — the class still switches for this session.
    }
    window.dispatchEvent(new Event(EVENT));
  },
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(
    (listener) => themeStore.subscribe(listener),
    () => themeStore.getSnapshot(),
    () => themeStore.getServerSnapshot(),
  );

  const setTheme = useCallback((next: Theme) => themeStore.apply(next), []);
  const toggle = useCallback(() => {
    themeStore.apply(themeStore.getSnapshot() === 'dark' ? 'light' : 'dark');
  }, []);

  const value = useMemo(() => ({ theme, resolved: theme, setTheme, toggle }), [theme, setTheme, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`group inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200/80 bg-white/70 px-3 text-sm font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300 ${className}`}
    >
      {resolved === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      <span className="hidden sm:inline">{resolved === 'dark' ? 'Light' : 'Dark'}</span>
    </button>
  );
}
