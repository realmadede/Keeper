import { beforeEach, describe, expect, it } from "vitest";
import {
  getThemePreference,
  isThemePreference,
  resolveTheme,
  setThemePreference,
  THEME_STORAGE_KEY,
} from "./theme";

const memoryStorage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => memoryStorage.get(key) ?? null,
    setItem: (key: string, val: string) => {
      memoryStorage.set(key, val);
    },
    removeItem: (key: string) => {
      memoryStorage.delete(key);
    },
    clear: () => {
      memoryStorage.clear();
    },
  },
  configurable: true,
});

describe("theme", () => {
  beforeEach(() => {
    memoryStorage.clear();
  });

  it("defaults to system when unset or invalid", () => {
    expect(getThemePreference()).toBe("system");
    memoryStorage.set(THEME_STORAGE_KEY, "invalid");
    expect(getThemePreference()).toBe("system");
    expect(isThemePreference("dark")).toBe(true);
    expect(isThemePreference("sepia")).toBe(false);
  });

  it("resolves explicit and system preferences accurately", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("persists theme preference via setThemePreference", () => {
    const resolved = setThemePreference("dark");
    expect(resolved).toBe("dark");
    expect(getThemePreference()).toBe("dark");

    const light = setThemePreference("light");
    expect(light).toBe("light");
    expect(getThemePreference()).toBe("light");
  });
});
