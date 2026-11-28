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

  it("defaults to normal (100%) when nothing is saved or storage has invalid value", () => {
    expect(getFontScalePreset()).toBe("normal");
    localStorage.setItem("keeper_font_scale_v1", "giant");
    expect(getFontScalePreset()).toBe("normal");
  });

  it("persists and resolves each preset scale accurately", () => {
    for (const opt of FONT_SCALE_OPTIONS) {
      const applied = setFontScalePreset(opt.id);
      expect(applied.id).toBe(opt.id);
      expect(applied.scale).toBe(opt.scale);
      expect(getFontScalePreset()).toBe(opt.id);
    }
  });

  it("exposes strictly increasing scale values from small to extra_large", () => {
    const scales = FONT_SCALE_OPTIONS.map((o) => o.scale);
    expect(scales).toEqual([0.9, 1, 1.125, 1.25]);
    expect(getFontScaleOption("extra_large").percentLabel).toBe("125%");
    expect(applyFontScale("large").scale).toBe(1.125);
  });
});
