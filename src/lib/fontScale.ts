export type FontScalePreset = "small" | "normal" | "large";

export interface FontScaleOption {
  id: FontScalePreset;
  label: string;
  shortLabel: string;
  percentLabel: string;
  hint: string;
  scale: number;
}

const FONT_SCALE_STORAGE_KEY = "keeper_font_scale_v1";

export const FONT_SCALE_OPTIONS: readonly FontScaleOption[] = [
  {
    id: "small",
    label: "Small",
    shortLabel: "Small",
    percentLabel: "92%",
    hint: "Compact text, fits more on screen",
    scale: 0.92,
  },
  {
    id: "normal",
    label: "Normal",
    shortLabel: "Normal",
    percentLabel: "100%",
    hint: "Default Keeper text size",
    scale: 1,
  },
  {
    id: "large",
    label: "Large",
    shortLabel: "Large",
    percentLabel: "110%",
    hint: "Bigger text for easier reading",
    scale: 1.1,
  },
] as const;

export function isFontScalePreset(value: unknown): value is FontScalePreset {
  return value === "small" || value === "normal" || value === "large";
}

export function getFontScaleOption(preset: FontScalePreset): FontScaleOption {
  return FONT_SCALE_OPTIONS.find((opt) => opt.id === preset) ?? FONT_SCALE_OPTIONS[1];
}

export function getFontScalePreset(): FontScalePreset {
  try {
    const raw = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
    if (isFontScalePreset(raw)) return raw;
    if (raw === "extra_large") return "large";
  } catch {
    // Ignore storage read errors
  }
  return "normal";
}

export function applyFontScale(preset?: FontScalePreset): FontScaleOption {
  const option = getFontScaleOption(preset ?? getFontScalePreset());
  if (typeof document !== "undefined" && document.documentElement) {
    // Keep root rem locked at 16px so spacing, padding, and layouts never shift or overlap.
    document.documentElement.style.removeProperty("font-size");
    document.documentElement.style.setProperty("--keeper-font-scale", String(option.scale));
    document.documentElement.dataset.fontScale = option.id;
  }
  return option;
}

export function setFontScalePreset(preset: FontScalePreset): FontScaleOption {
  const option = getFontScaleOption(preset);
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, option.id);
  } catch {
    // Ignore storage write errors
  }
  return applyFontScale(option.id);
}
