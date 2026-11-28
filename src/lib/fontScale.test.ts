import { beforeEach, describe, expect, it } from "vitest";
import {
  applyFontScale,
  FONT_SCALE_OPTIONS,
  getFontScaleOption,
  getFontScalePreset,
  setFontScalePreset,
} from "./fontScale";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("fontScale engine", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it("defaults to normal (100%) on missing/invalid values and maps legacy extra_large to large", () => {
    expect(getFontScalePreset()).toBe("normal");
    localStorage.setItem("keeper_font_scale_v1", "giant");
    expect(getFontScalePreset()).toBe("normal");
    localStorage.setItem("keeper_font_scale_v1", "extra_large");
    expect(getFontScalePreset()).toBe("large");
  });

  it("persists and resolves each preset scale accurately", () => {
    for (const opt of FONT_SCALE_OPTIONS) {
      const applied = setFontScalePreset(opt.id);
      expect(applied.id).toBe(opt.id);
      expect(applied.scale).toBe(opt.scale);
      expect(getFontScalePreset()).toBe(opt.id);
    }
  });

  it("exposes strictly 3 safe presets (small, normal, large)", () => {
    expect(FONT_SCALE_OPTIONS.map((o) => o.id)).toEqual(["small", "normal", "large"]);
    expect(FONT_SCALE_OPTIONS.map((o) => o.scale)).toEqual([0.92, 1, 1.1]);
    expect(getFontScaleOption("large").percentLabel).toBe("110%");
    expect(applyFontScale("large").scale).toBe(1.1);
  });
});
