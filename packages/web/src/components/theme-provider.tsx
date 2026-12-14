import { DEFAULT_THEME, THEME_STORAGE_KEY, isTheme } from '@/lib/theme.ts';
import type { Theme } from '@/lib/theme.ts';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

// No default value: the useTheme guard below is only meaningful if a consumer
// outside the provider actually reads undefined.
const ThemeProviderContext = createContext<ThemeProviderState | undefined>(
  undefined,
);

// localStorage can throw (storage disabled, sandboxed frames); the theme
// then simply isn't persisted.
function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(stored) ? stored : null;
  } catch {
    return null;
  }
}

function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Not persisted; the choice still applies for this session.
  }
}

type ThemeProviderProps = {
  children: ReactNode;
  defaultTheme?: Theme;
};

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_THEME,
}: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(
    () => readStoredTheme() ?? defaultTheme,
  );

  // index.html applies the stored theme before first paint; this keeps the
  // <html> class in sync afterwards, including OS theme flips in system mode.
  useEffect(() => {
    const root = window.document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      root.classList.remove('light', 'dark');
      root.classList.add(
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme,
      );
    };
    apply();

    if (theme !== 'system') return undefined;
    media.addEventListener('change', apply);
    return () => {
      media.removeEventListener('change', apply);
    };
  }, [theme]);

  const value = {
    theme,
    setTheme: (next: Theme) => {
      storeTheme(next);
      setTheme(next);
    },
  };

  return <ThemeProviderContext value={value}>{children}</ThemeProviderContext>;
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error('useTheme must be used within a ThemeProvider');

  return context;
};
