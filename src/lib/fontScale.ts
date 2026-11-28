export type FontScalePreset = "small" | "normal" | "large" | "extra_large";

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
    percentLabel: "90%",
    hint: "Compact text, fits more on screen",
    scale: 0.9,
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
    percentLabel: "112%",
    hint: "Bigger text for easier reading",
    scale: 1.125,
  },
  {
    id: "extra_large",
    label: "Extra large",
    shortLabel: "XL",
    percentLabel: "125%",
    hint: "Largest text for maximum eye comfort",
    scale: 1.25,
  },
] as const;

export function isFontScalePreset(value: unknown): value is FontScalePreset {
  return (
    value === "small" || value === "normal" || value === "large" || value === "extra_large"
  );
}

export function getFontScaleOption(preset: FontScalePreset): FontScaleOption {
  return FONT_SCALE_OPTIONS.find((opt) => opt.id === preset) ?? FONT_SCALE_OPTIONS[1];
}

export function getFontScalePreset(): FontScalePreset {
  try {
    const raw = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
    if (isFontScalePreset(raw)) return raw;
  } catch {
    // Ignore storage read errors
  }
  return "normal";
}

export function applyFontScale(preset?: FontScalePreset): FontScaleOption {
  const option = getFontScaleOption(preset ?? getFontScalePreset());
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.style.setProperty("--keeper-font-scale", String(option.scale));
    document.documentElement.style.fontSize = `${(16 * option.scale).toFixed(2)}px`;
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
