import { useEffect } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";

interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  itemLabel: string;
  itemMeta?: string;
  warning?: string | null;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

/**
 * Minimal Apple-style confirmation alert dialog to prevent accidental deletions.
 */
export function ConfirmDeleteModal({
  open,
  title,
  itemLabel,
  itemMeta,
  warning,
  confirmLabel = "Delete",
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onCancel, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-stone-900/40 px-5 py-6"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[340px] rounded-[24px] border border-stone-900/[0.08] bg-white p-5 shadow-[0_24px_60px_rgba(28,28,30,0.22)] space-y-4"
      >
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
            {warning ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <Trash2 className="h-5 w-5" />
            )}
          </div>
          <h3
            id="confirm-delete-title"
            className="text-base font-semibold tracking-tight text-[#1C1C1E]"
          >
            {title}
          </h3>
          <div className="w-full rounded-xl bg-[#F6F5F2] px-3 py-2 text-center">
            <div className="truncate text-sm font-medium text-[#1C1C1E]">{itemLabel}</div>
            {itemMeta && (
              <div className="mt-0.5 text-xs text-[#52525B] tabular-nums">{itemMeta}</div>
            )}
          </div>
          {warning ? (
            <p className="text-xs leading-relaxed text-rose-700">{warning}</p>
          ) : (
            <p className="text-xs leading-relaxed text-[#52525B]">
              This removes the item for everyone in your house and notifies roommates.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex h-10 items-center justify-center rounded-full border border-stone-900/10 bg-[#F6F5F2] px-4 text-sm font-medium text-[#1C1C1E] hover:bg-stone-200/70 disabled:opacity-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className="flex h-10 items-center justify-center rounded-full bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? "Deleting..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
