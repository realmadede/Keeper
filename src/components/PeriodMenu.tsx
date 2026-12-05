import { useEffect, useRef, useState } from "react";
import { Calendar, Check } from "lucide-react";

export interface PeriodMenuOption {
  key: string;
  label: string;
  selected: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

interface PeriodMenuProps {
  items: PeriodMenuOption[];
}

/**
 * Lightweight frosted-glass period dropdown with zero SVG filter overhead.
 */
export function PeriodMenu({ items }: PeriodMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-label="Select period"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className="keeper-glass flex h-8 w-8 items-center justify-center rounded-xl text-[#1C1C1E] hover:bg-white transition-colors active:scale-95 cursor-pointer"
      >
        <Calendar className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="keeper-glass absolute right-0 top-10 z-50 min-w-[168px] rounded-2xl p-1.5 shadow-[0_14px_32px_rgba(28,28,30,0.14)]"
        >
          {items.map((item) => (
            <div key={item.key}>
              {item.dividerBefore && <div className="my-1 h-px bg-stone-900/[0.08]" />}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  item.onSelect();
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                  item.selected
                    ? "bg-[#1C1C1E] text-white"
                    : "text-[#1C1C1E] hover:bg-stone-900/[0.06]"
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.selected && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
