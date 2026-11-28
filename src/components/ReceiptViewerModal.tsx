import { useEffect, useState } from "react";
import { Button, Glass } from "glisse";
import { AlertCircle, Loader2, Receipt, X } from "lucide-react";
import { formatTZS } from "../lib/format";
import { resolveReceiptSignedUrl } from "../lib/receipts";
import type { Transaction } from "../types";

interface ReceiptViewerModalProps {
  transaction: Transaction | null;
  onClose: () => void;
}

export function ReceiptViewerModal({ transaction, onClose }: ReceiptViewerModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!transaction?.receipt_path) {
      setImageUrl(null);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setImageUrl(null);

    void resolveReceiptSignedUrl(transaction.receipt_path)
      .then((url) => {
        if (active) setImageUrl(url);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not open receipt photo.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [transaction]);

  useEffect(() => {
    if (!transaction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, transaction]);

  if (!transaction) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/65 p-4"
      onClick={onClose}
    >
      <Glass
        role="dialog"
        aria-modal="true"
        className="w-full max-w-[420px] max-h-[88dvh] flex flex-col overflow-hidden rounded-[28px] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8F703F]">
              <Receipt className="h-3.5 w-3.5" />
              <span>Receipt proof</span>
            </div>
            <h3 className="truncate text-sm font-semibold text-[#1C1C1E] mt-0.5">
              {transaction.description}
            </h3>
            <p className="text-xs text-[#52525B] tabular-nums">
              {formatTZS(transaction.amount)} · {transaction.transaction_date}
            </p>
          </div>
          <Button
            type="button"
            aria-label="Close receipt viewer"
            onClick={onClose}
            icon={<X className="h-4 w-4 text-[#52525B]" />}
            className="!h-9 !w-9 shrink-0"
          />
        </div>

        <div className="flex-1 overflow-auto rounded-2xl bg-[#F6F5F2] border border-stone-900/[0.08] flex items-center justify-center min-h-[240px]">
          {loading ? (
            <div className="flex flex-col items-center gap-2 py-12 text-xs text-[#52525B]">
              <Loader2 className="h-5 w-5 animate-spin text-[#8F703F]" />
              <span>Loading receipt...</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-2 p-6 text-center text-xs text-rose-700">
              <AlertCircle className="h-5 w-5" />
              <span>{error}</span>
            </div>
          ) : imageUrl ? (
            <img
              src={imageUrl}
              alt={`Receipt for ${transaction.description}`}
              className="max-h-[65dvh] w-full object-contain rounded-xl"
            />
          ) : null}
        </div>
      </Glass>
    </div>
  );
}
