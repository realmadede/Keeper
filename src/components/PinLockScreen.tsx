import { useCallback, useEffect, useRef, useState } from "react";
import { Glass } from "glisse";
import { Delete, Fingerprint } from "lucide-react";
import {
  checkBiometricAvailable,
  isBiometricsEnabled,
  verifyBiometricIdentity,
} from "../lib/biometrics";
import { KeeperLogo } from "./KeeperLogo";

const PIN_HASH_KEY = "keeper_app_pin_hash_v1";
const PIN_LOCK_DELAY_KEY = "keeper_app_pin_lock_delay_v1";

export type PinLockDelaySeconds = 0 | 60 | 300;

export function getPinLockDelaySeconds(): PinLockDelaySeconds {
  try {
    const raw = Number(localStorage.getItem(PIN_LOCK_DELAY_KEY));
    if (raw === 60 || raw === 300) return raw;
    return 0;
  } catch {
    return 0;
  }
}

export function setPinLockDelaySeconds(seconds: PinLockDelaySeconds): void {
  try {
    localStorage.setItem(PIN_LOCK_DELAY_KEY, String(seconds));
  } catch {
    // Ignore storage errors
  }
}

export function shouldLockAfterBackground(
  backgroundedAtMs: number | null,
  nowMs: number,
  delaySeconds: PinLockDelaySeconds,
): boolean {
  if (delaySeconds <= 0) return true;
  if (backgroundedAtMs === null) return false;
  return nowMs - backgroundedAtMs >= delaySeconds * 1000;
}

export async function hashPin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`keeper-pin:${pin}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function getStoredPinHash(): string | null {
  try {
    return localStorage.getItem(PIN_HASH_KEY);
  } catch {
    return null;
  }
}

export function setStoredPinHash(hash: string | null): void {
  try {
    if (hash) localStorage.setItem(PIN_HASH_KEY, hash);
    else localStorage.removeItem(PIN_HASH_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface PinLockScreenProps {
  expectedHash: string;
  onUnlock: () => void;
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "bio", "0", "del"] as const;

function triggerHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration environments
  }
}

export function PinLockScreen({ expectedHash, onUnlock }: PinLockScreenProps) {
  const [digits, setDigits] = useState("");
  const [revealedIndex, setRevealedIndex] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [canUseBiometric, setCanUseBiometric] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);

  const triggerBiometric = useCallback(async () => {
    const ok = await verifyBiometricIdentity();
    if (ok) onUnlock();
  }, [onUnlock]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let bioTimer: number | null = null;
    if (!isBiometricsEnabled()) return;
    void checkBiometricAvailable().then((avail) => {
      if (!active || !avail) return;
      setCanUseBiometric(true);
      // Small delay so Android finishes restoring window focus after resume before opening biometrics
      bioTimer = window.setTimeout(() => {
        if (active) void triggerBiometric();
      }, 250);
    });
    return () => {
      active = false;
      if (bioTimer) window.clearTimeout(bioTimer);
    };
  }, [triggerBiometric]);

  const handlePress = async (key: string) => {
    if (key === "bio") {
      if (canUseBiometric) void triggerBiometric();
      return;
    }
    setError(false);
    if (key === "del") {
      if (digits.length === 0) return;
      triggerHaptic(10);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      setRevealedIndex(null);
      setDigits((prev) => prev.slice(0, -1));
      return;
    }
    if (digits.length >= 4) return;
    triggerHaptic(10);
    const next = digits + key;
    setDigits(next);

    // Briefly reveal the newly typed digit for ~2 seconds before masking into a dot
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setRevealedIndex(next.length - 1);
    hideTimerRef.current = window.setTimeout(() => {
      setRevealedIndex(null);
    }, 2000);

    if (next.length === 4) {
      const hashed = await hashPin(next);
      if (hashed === expectedHash) {
        setDigits("");
        setRevealedIndex(null);
        onUnlock();
      } else {
        triggerHaptic([35, 30, 35]);
        setError(true);
        const pillEl = pillRef.current;
        if (pillEl) {
          pillEl.classList.remove("keeper-pin-shake");
          void pillEl.offsetWidth;
          pillEl.classList.add("keeper-pin-shake");
        }
        setTimeout(() => {
          setDigits("");
          setRevealedIndex(null);
        }, 400);
      }
    }
  };

  return (
    <div
      className="keeper-pin-screen fixed inset-0 z-[100] flex flex-col justify-between overflow-hidden bg-[#F6F5F2] px-6 select-none"
      style={{
        paddingTop: "max(env(safe-area-inset-top, 0px), 24px)",
        paddingBottom: "max(env(safe-area-inset-bottom, 0px), 32px)",
      }}
    >
      {/* Subtle warm-gold ambient glow behind the logo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full opacity-55 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(214, 181, 124, 0.34) 0%, rgba(214, 181, 124, 0) 70%)",
        }}
      />

      {/* Upper Area: Logo, Single Title, and 4-Dot Glisse Pill */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-center text-center">
        <KeeperLogo
          size={58}
          className="drop-shadow-[0_10px_22px_rgba(28,28,30,0.14)]"
        />

        <div className="mt-4 flex h-7 items-center justify-center">
          <h1
            className={`text-[17px] font-semibold tracking-[-0.01em] transition-colors ${
              error ? "text-rose-600" : "text-[#1C1C1E]"
            }`}
          >
            {error ? "Incorrect PIN" : "Enter PIN"}
          </h1>
        </div>

        {/* 4 Clean Circular Dots inside a Single Subtle Glisse Pill */}
        <div
          ref={pillRef}
          onAnimationEnd={(e) => {
            if (e.animationName === "keeper-pin-shake") {
              e.currentTarget.classList.remove("keeper-pin-shake");
            }
          }}
          className="mt-5 flex justify-center"
        >
          <Glass className="inline-flex h-12 items-center justify-center gap-5 rounded-full px-7">
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < digits.length;
              const showChar = filled && revealedIndex === idx && !error;
              return (
                <span
                  key={idx}
                  className="flex h-6 w-6 items-center justify-center"
                >
                  {showChar ? (
                    <span className="text-[17px] font-semibold tabular-nums text-[#1C1C1E]">
                      {digits[idx]}
                    </span>
                  ) : filled ? (
                    <span
                      className={`h-3 w-3 rounded-full transition-all duration-150 ${
                        error ? "bg-rose-600" : "bg-[#1C1C1E]"
                      }`}
                    />
                  ) : (
                    <span className="h-3 w-3 rounded-full border-[1.5px] border-stone-400/75 transition-all duration-150" />
                  )}
                </span>
              );
            })}
          </Glass>
        </div>
      </div>

      {/* Lower Area: Thumb-Friendly Classic Banking Circles Keypad */}
      <div className="relative z-10 mx-auto w-full max-w-[276px] pb-2">
        <div className="grid grid-cols-3 justify-items-center gap-x-6 gap-y-3.5 sm:gap-y-4">
          {DIGITS.map((key) => {
            if (key === "bio") {
              if (!canUseBiometric) {
                return <div key="empty-bio" className="h-[64px] w-[64px] sm:h-[68px] sm:w-[68px]" aria-hidden="true" />;
              }
              return (
                <button
                  key={key}
                  type="button"
                  aria-label="Unlock with fingerprint or face"
                  onClick={() => void handlePress(key)}
                  className="flex h-[64px] w-[64px] sm:h-[68px] sm:w-[68px] items-center justify-center rounded-full border border-[#D6B57C]/35 bg-[#FDFBF7] text-[#8F703F] shadow-[0_2px_10px_rgba(143,112,63,0.08)] active:scale-90 active:bg-[#F4EDE0] transition-[transform,background-color] duration-100 cursor-pointer"
                >
                  <Fingerprint className="h-6 w-6" />
                </button>
              );
            }

            if (key === "del") {
              const hidden = digits.length === 0;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label="Delete digit"
                  aria-hidden={hidden}
                  tabIndex={hidden ? -1 : 0}
                  onClick={() => void handlePress(key)}
                  className={`flex h-[64px] w-[64px] sm:h-[68px] sm:w-[68px] items-center justify-center rounded-full text-[#52525B] active:scale-90 active:bg-stone-900/[0.06] transition-[opacity,transform,background-color] duration-150 ${
                    hidden
                      ? "pointer-events-none scale-90 opacity-0"
                      : "cursor-pointer scale-100 opacity-100"
                  }`}
                >
                  <Delete className="h-5 w-5" />
                </button>
              );
            }

            return (
              <button
                key={key}
                type="button"
                aria-label={`Digit ${key}`}
                onClick={() => void handlePress(key)}
                className="flex h-[64px] w-[64px] sm:h-[68px] sm:w-[68px] items-center justify-center rounded-full border border-stone-900/[0.06] bg-white text-[24px] font-medium tabular-nums text-[#1C1C1E] shadow-[0_2px_10px_rgba(28,28,30,0.05)] active:scale-90 active:bg-stone-100 active:shadow-none transition-[transform,background-color,box-shadow] duration-100 cursor-pointer"
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
