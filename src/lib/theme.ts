export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "keeper_theme_pref_v1";

const themeListeners = new Set<(resolved: ResolvedTheme, pref: ThemePreference) => void>();

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function getThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemePreference(raw)) return raw;
  } catch {
    // Ignore storage read errors
  }
  return "system";
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark = getSystemPrefersDark(),
): ResolvedTheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemPrefersDark ? "dark" : "light";
}

export function applyTheme(preference?: ThemePreference): ResolvedTheme {
  const pref = preference ?? getThemePreference();
  const resolved = resolveTheme(pref);

  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePref = pref;
    document.documentElement.style.colorScheme = resolved;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute("content", resolved === "dark" ? "#121214" : "#F6F5F2");
    }
  }

  for (const listener of themeListeners) {
    listener(resolved, pref);
  }
  return resolved;
}

export function setThemePreference(preference: ThemePreference): ResolvedTheme {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage write errors
  }
  return applyTheme(preference);
}

export function subscribeThemeChanges(
  listener: (resolved: ResolvedTheme, pref: ThemePreference) => void,
): () => void {
  themeListeners.add(listener);

  let mql: MediaQueryList | null = null;
  const onSystemChange = () => {
    if (getThemePreference() === "system") {
      applyTheme("system");
    }
  };

  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    mql = window.matchMedia("(prefers-color-scheme: dark)");
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onSystemChange);
    } else if (typeof mql.addListener === "function") {
      mql.addListener(onSystemChange);
    }
  }

  return () => {
    themeListeners.delete(listener);
    if (mql) {
      if (typeof mql.removeEventListener === "function") {
        mql.removeEventListener("change", onSystemChange);
      } else if (typeof mql.removeListener === "function") {
        mql.removeListener(onSystemChange);
      }
    }
  };
}
