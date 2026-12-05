import { useEffect } from "react";
import {
  Bell,
  CalendarClock,
  CheckCheck,
  History,
  Pencil,
  ReceiptText,
  ShoppingBasket,
  X,
} from "lucide-react";
import type { InboxItem } from "../lib/inbox";

interface NotificationsInboxModalProps {
  open: boolean;
  items: InboxItem[];
  unreadCount: number;
  onClose: () => void;
  onMarkAllRead: () => void;
  onSelectItem: (item: InboxItem) => void;
}

function ItemIcon({ kind }: { kind: InboxItem["kind"] }) {
  if (kind === "bill_due") {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
        <CalendarClock className="h-4 w-4" />
      </span>
    );
  }
  if (kind === "edit") {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
        <Pencil className="h-4 w-4" />
      </span>
    );
  }
  if (kind === "need") {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#52525B]">
        <ShoppingBasket className="h-4 w-4" />
      </span>
    );
  }
  if (kind === "activity") {
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#52525B]">
        <History className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#1C1C1E]">
      <ReceiptText className="h-4 w-4" />
    </span>
  );
}

export function NotificationsInboxModal({
  open,
  items,
  unreadCount,
  onClose,
  onMarkAllRead,
  onSelectItem,
}: NotificationsInboxModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-900/35 backdrop-blur-xs p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Household notifications"
        className="w-full max-w-[430px] max-h-[82dvh] flex flex-col overflow-hidden rounded-[20px] border border-stone-900/10 bg-white/95 shadow-2xl backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-stone-900/[0.06] px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#1C1C1E]">Notifications</h3>
            <p className="text-xs text-[#52525B]">
              {unreadCount > 0
                ? `${unreadCount} unread ${unreadCount === 1 ? "update" : "updates"}`
                : "Recent household updates and bills"}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-stone-900/10 bg-[#F6F5F2] px-2.5 text-xs font-medium text-[#1C1C1E] hover:bg-stone-200/60 transition-colors cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark read</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Close notifications"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50 hover:text-[#1C1C1E] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Feed */}
        <div className="overflow-y-auto no-scrollbar divide-y divide-stone-900/[0.06]">
          {items.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F6F5F2] text-[#8E8E93]">
                <Bell className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-[#1C1C1E]">You&apos;re all caught up</p>
              <p className="text-xs text-[#52525B]">
                Roommate entries, edits, needs, and upcoming bills will appear here.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item)}
                className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F6F5F2]/80 cursor-pointer ${
                  item.isUnread ? "bg-[#FDFBF7]" : "bg-white"
                }`}
              >
                <ItemIcon kind={item.kind} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#1C1C1E]">
                      {item.title}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#8E8E93] tabular-nums">
                      {item.timeLabel}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[#52525B] leading-snug line-clamp-2">
                    {item.body}
                  </p>
                </div>
                {item.isUnread && (
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#C6A87C]"
                  />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
