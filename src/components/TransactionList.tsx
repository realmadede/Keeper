import { useState, type ReactNode } from "react";
import { ContextMenu } from "glisse";
import { Lock, Pencil, Trash2 } from "lucide-react";
import { formatShortDate, formatTZS, getInitials } from "../lib/format";
import { canModifyTransaction } from "../lib/recordGuards";
import { getCategoryMeta, isOwnPocketExpense, type Transaction } from "../types";
import { ConfirmDeleteModal } from "./ConfirmDeleteModal";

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
}: TransactionListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingDeleteTx, setPendingDeleteTx] = useState<Transaction | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const visible = maxItems ? transactions.slice(0, maxItems) : transactions;

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setExpandedId(null);
      setPendingDeleteTx(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-base font-semibold text-[#1C1C1E]">{title}</h2>
        {onViewAll && transactions.length > (maxItems ?? 0) && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
          >
            View all ({transactions.length})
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
        <div className="divide-y divide-stone-900/[0.06]">
          {visible.map((tx) => {
            const isContribution = tx.type === "contribution";
            const ownPocket = isOwnPocketExpense(tx);
            const cat = getCategoryMeta(tx.category);
            const recorderName = tx.recorder?.full_name ?? "Former member";
            const creditedProfile =
              (isContribution || ownPocket) && tx.payer ? tx.payer : tx.recorder;
            const displayName = creditedProfile?.full_name ?? recorderName;
            const avatarColor = creditedProfile?.avatar_color ?? "#BFA377";
            const recordedOnBehalf =
              (isContribution || ownPocket) && tx.paid_by && tx.paid_by !== tx.recorded_by;
            const isPendingSync = tx.id.startsWith("offline-");
            const modifyPerm = isPendingSync
              ? { allowed: false as const, reason: undefined }
              : canModifyTransaction(tx, currentUserId);
            const isExpanded = expandedId === tx.id;
            const isNew = Boolean(newTransactionIds?.has(tx.id));

            return (
              <ContextMenu
                key={tx.id}
                aria-label={`Actions for ${displayName}`}
                disabled={!modifyPerm.allowed}
                items={[
                  {
                    label: "Edit entry",
                    icon: <Pencil className="h-3.5 w-3.5" />,
                    onSelect: () => onEdit(tx),
                  },
                  "separator",
                  {
                    label: "Delete entry",
                    icon: <Trash2 className="h-3.5 w-3.5" />,
                    destructive: true,
                    onSelect: () => setPendingDeleteTx(tx),
                  },
                ]}
                className="py-3 first:pt-1 last:pb-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setExpandedId(isExpanded ? null : tx.id);
                  }}
                  className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                      style={{ backgroundColor: avatarColor }}
                    >
                      {getInitials(displayName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-sm font-medium text-[#1C1C1E]">
                          {displayName}
                        </span>
                        {ownPocket && (
                          <span className="shrink-0 rounded-md border border-[#C6A87C]/35 bg-[#F6F5F2] px-1.5 py-0.5 text-[10px] font-medium text-[#8F703F]">
                            Own pocket
                          </span>
                        )}
                        {isPendingSync && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] font-medium text-[#8F703F]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
                            Pending sync
                          </span>
                        )}
                        {isNew && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] font-medium text-[#8F703F]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
                            New
                          </span>
                        )}
                        {tx.updated_at && (
                          <span className="shrink-0 rounded-md bg-stone-100 px-1.5 py-0.5 text-[11px] text-[#8E8E93]">
                            Edited
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-[#8E8E93] mt-0.5">
                        {cat.label} · {formatShortDate(tx.transaction_date)}
                        {recordedOnBehalf ? ` · via ${recorderName.split(" ")[0]}` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-end shrink-0">
                    <div
                      className={`text-sm font-semibold tabular-nums ${
                        isContribution ? "text-emerald-700" : "text-[#1C1C1E]"
                      }`}
                    >
                      {isContribution ? "+" : "-"}
                      {formatTZS(tx.amount)}
                    </div>
                    <span className="mt-0.5 max-w-[148px] lg:max-w-[300px] truncate text-xs text-[#8E8E93]">
                      {tx.description}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F6F5F2] px-3 py-2 text-xs text-[#52525B]">
                    <span>
                      {recordedOnBehalf ? (
                        <>
                          Paid by <strong className="font-medium text-[#1C1C1E]">{displayName}</strong> ·
                          recorded by <strong className="font-medium text-[#1C1C1E]">{recorderName}</strong>
                        </>
                      ) : (
                        <>
                          Recorded by <strong className="font-medium text-[#1C1C1E]">{recorderName}</strong>
                        </>
                      )}{" "}
                      on {tx.transaction_date}
                      {ownPocket ? " · counted toward weekly share" : ""}
                    </span>
                    {modifyPerm.allowed ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onEdit(tx)}
                          className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium text-[#1C1C1E] border border-stone-900/10 hover:bg-stone-50 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteTx(tx)}
                          className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium text-rose-700 border border-rose-700/20 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      </div>
                    ) : modifyPerm.reason === "locked_after_24h" ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[11px] text-[#8E8E93] border border-stone-900/[0.08]">
                        <Lock className="h-3 w-3" />
                        Locked after 24h
                      </span>
                    ) : null}
                  </div>
                )}
              </ContextMenu>
            );
          })}
        </div>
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
