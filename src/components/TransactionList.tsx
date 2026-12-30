import { useMemo, useState, type ReactNode } from "react";
import { Modal } from "glisse";
import { Lock, Pencil, Trash2 } from "lucide-react";
import { formatShortDate, formatTZS, getInitials } from "../lib/format";
import { canModifyTransaction } from "../lib/recordGuards";
import { getCategoryMeta, isOwnPocketExpense, type Transaction } from "../types";
import { CategoryIcon } from "./CategoryIcon";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";
import { SoftButton } from "./LightControls";

interface TransactionListProps {
  title?: string;
  transactions: Transaction[];
  currentUserId: string;
  newTransactionIds?: Set<string>;
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => Promise<void>;
  maxItems?: number;
  onViewAll?: () => void;
  emptyState?: ReactNode;
  groupByDate?: boolean;
}

export function TransactionList({
  title = "Recent activity",
  transactions,
  currentUserId,
  newTransactionIds,
  onEdit,
  onDelete,
  maxItems,
  onViewAll,
  emptyState,
  groupByDate = true,
}: TransactionListProps) {
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [pendingDeleteTx, setPendingDeleteTx] = useState<Transaction | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const visible = useMemo(
    () => (maxItems ? transactions.slice(0, maxItems) : transactions),
    [maxItems, transactions],
  );

  const grouped = useMemo(() => {
    if (!groupByDate) {
      return [{ dateISO: "all", label: "", items: visible }];
    }
    const map = new Map<string, Transaction[]>();
    for (const tx of visible) {
      const key = tx.transaction_date;
      const list = map.get(key);
      if (list) list.push(tx);
      else map.set(key, [tx]);
    }
    return Array.from(map.entries()).map(([dateISO, items]) => ({
      dateISO,
      label: formatShortDate(dateISO),
      items,
    }));
  }, [groupByDate, visible]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setSelectedTx(null);
      setPendingDeleteTx(null);
    } finally {
      setDeletingId(null);
    }
  };

  const selectedMeta = useMemo(() => {
    if (!selectedTx) return null;
    const isContribution = selectedTx.type === "contribution";
    const ownPocket = isOwnPocketExpense(selectedTx);
    const cat = getCategoryMeta(selectedTx.category);
    const recorderName = selectedTx.recorder?.full_name ?? "Former member";
    const creditedProfile =
      (isContribution || ownPocket) && selectedTx.payer ? selectedTx.payer : selectedTx.recorder;
    const displayName = creditedProfile?.full_name ?? recorderName;
    const avatarColor = creditedProfile?.avatar_color ?? "#BFA377";
    const recordedOnBehalf =
      (isContribution || ownPocket) &&
      selectedTx.paid_by &&
      selectedTx.paid_by !== selectedTx.recorded_by;
    const isPendingSync = selectedTx.id.startsWith("offline-");
    const modifyPerm = isPendingSync
      ? { allowed: false as const, reason: undefined }
      : canModifyTransaction(selectedTx, currentUserId);
    return {
      isContribution,
      ownPocket,
      cat,
      recorderName,
      displayName,
      avatarColor,
      recordedOnBehalf,
      isPendingSync,
      modifyPerm,
    };
  }, [currentUserId, selectedTx]);

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-base font-semibold text-[#1C1C1E]">{title}</h2>
        {onViewAll && transactions.length > (maxItems ?? 0) && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-medium text-[#8F703F] hover:text-[#1C1C1E] transition-colors cursor-pointer"
          >
            See all ({transactions.length})
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        emptyState ?? (
          <div className="my-2 rounded-xl bg-[#F6F5F2] py-8 px-4 text-center">
            <p className="text-sm font-medium text-[#52525B]">No transactions yet</p>
            <p className="text-xs text-[#8E8E93] mt-1">
              Contributions and household expenses appear here for everyone
            </p>
          </div>
        )
      ) : (
        <div className="space-y-3">
          {grouped.map((group) => (
            <div key={group.dateISO}>
              {group.label && (
                <div className="pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-[#8E8E93]">
                  {group.label}
                </div>
              )}
              <div className="divide-y divide-stone-900/[0.06]">
                {group.items.map((tx) => {
                  const isContribution = tx.type === "contribution";
                  const ownPocket = isOwnPocketExpense(tx);
                  const cat = getCategoryMeta(tx.category);
                  const recorderName = tx.recorder?.full_name ?? "Former member";
                  const creditedProfile =
                    (isContribution || ownPocket) && tx.payer ? tx.payer : tx.recorder;
                  const displayName = creditedProfile?.full_name ?? recorderName;
                  const avatarColor = creditedProfile?.avatar_color ?? "#BFA377";
                  const isPendingSync = tx.id.startsWith("offline-");
                  const isNew = Boolean(newTransactionIds?.has(tx.id));

                  return (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => setSelectedTx(tx)}
                      className="flex w-full items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0 text-left transition-colors active:opacity-75 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                          style={{ backgroundColor: avatarColor }}
                        >
                          {getInitials(displayName)}
                          {isNew && (
                            <span
                              aria-label="New entry"
                              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#C6A87C]"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-sm font-medium text-[#1C1C1E]">
                              {tx.description}
                            </span>
                            {ownPocket && (
                              <span className="shrink-0 rounded-md bg-[#F6F5F2] px-1.5 py-0.5 text-[10px] font-medium text-[#8F703F]">
                                Own pocket
                              </span>
                            )}
                            {isPendingSync && (
                              <span className="shrink-0 rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-[#8F703F]">
                                Syncing
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-[#8E8E93] mt-0.5">
                            {displayName.split(" ")[0]} · {cat.label}
                            {tx.updated_at ? " · Edited" : ""}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div
                          className={`text-sm font-semibold tabular-nums ${
                            isContribution ? "text-emerald-700" : "text-[#1C1C1E]"
                          }`}
                        >
                          {isContribution ? "+" : "-"}
                          {formatTZS(tx.amount)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Clean Liquid Glass Entry Detail Sheet/Modal */}
      {selectedTx && selectedMeta && (
        <Modal
          open
          onOpenChange={(next) => {
            if (!next) setSelectedTx(null);
          }}
          title={selectedMeta.isContribution ? "Contribution details" : "Expense details"}
        >
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F6F5F2] p-4 text-center">
              <div
                className={`text-2xl font-bold tabular-nums ${
                  selectedMeta.isContribution ? "text-emerald-700" : "text-[#1C1C1E]"
                }`}
              >
                {selectedMeta.isContribution ? "+" : "-"}
                {formatTZS(selectedTx.amount)}
              </div>
              <div className="mt-1 text-sm font-medium text-[#1C1C1E]">
                {selectedTx.description}
              </div>
              <div className="mt-1 inline-flex items-center gap-1.5 text-xs text-[#52525B]">
                {selectedTx.category !== "contribution" && (
                  <CategoryIcon category={selectedTx.category} className="h-3.5 w-3.5" />
                )}
                <span>{selectedMeta.cat.label}</span>
                <span>·</span>
                <span>{selectedTx.transaction_date}</span>
              </div>
            </div>

            <div className="divide-y divide-stone-900/[0.06] rounded-2xl border border-stone-900/[0.08] bg-white px-3.5 text-xs">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#8E8E93]">
                  {selectedMeta.isContribution || selectedMeta.ownPocket ? "Credited to" : "Recorded by"}
                </span>
                <span className="font-medium text-[#1C1C1E]">{selectedMeta.displayName}</span>
              </div>
              {selectedMeta.recordedOnBehalf && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8E8E93]">Logged by</span>
                  <span className="font-medium text-[#1C1C1E]">{selectedMeta.recorderName}</span>
                </div>
              )}
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#8E8E93]">Source</span>
                <span className="font-medium text-[#1C1C1E]">
                  {selectedMeta.isContribution
                    ? "Weekly household pool"
                    : selectedMeta.ownPocket
                      ? "Own pocket (counts toward weekly share)"
                      : "House cash"}
                </span>
              </div>
              {selectedTx.updated_at && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[#8E8E93]">Status</span>
                  <span className="font-medium text-[#52525B]">Edited</span>
                </div>
              )}
            </div>

            {selectedMeta.modifyPerm.allowed ? (
              <div className="grid grid-cols-2 gap-2.5">
                <SoftButton
                  onClick={() => {
                    const tx = selectedTx;
                    setSelectedTx(null);
                    onEdit(tx);
                  }}
                  icon={<Pencil className="h-3.5 w-3.5" />}
                  className="w-full"
                >
                  Edit
                </SoftButton>
                <SoftButton
                  variant="destructive"
                  onClick={() => setPendingDeleteTx(selectedTx)}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  className="w-full"
                >
                  Delete
                </SoftButton>
              </div>
            ) : selectedMeta.modifyPerm.reason === "locked_after_24h" ? (
              <div className="flex items-center justify-center gap-1.5 rounded-xl bg-[#F6F5F2] py-2.5 text-xs text-[#8E8E93]">
                <Lock className="h-3.5 w-3.5" />
                <span>Entries lock 24 hours after recording</span>
              </div>
            ) : null}
          </div>
        </Modal>
      )}

      <ConfirmDeleteModal
        open={Boolean(pendingDeleteTx)}
        title="Delete record?"
        itemLabel={pendingDeleteTx?.description || "Household entry"}
        itemMeta={
          pendingDeleteTx
            ? `${pendingDeleteTx.type === "contribution" ? "+" : "-"}${formatTZS(pendingDeleteTx.amount)} · ${pendingDeleteTx.transaction_date}`
            : undefined
        }
        busy={Boolean(pendingDeleteTx && deletingId === pendingDeleteTx.id)}
        onCancel={() => setPendingDeleteTx(null)}
        onConfirm={async () => {
          if (!pendingDeleteTx) return;
          await handleDelete(pendingDeleteTx.id);
        }}
      />
    </section>
  );
}
