import { Button, Dialog } from "glisse";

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
 * Glisse Liquid Glass confirmation alert to prevent accidental deletions.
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
  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      title={title}
      description={
        <span className="block space-y-1.5">
          <span className="block truncate font-medium">{itemLabel}</span>
          {itemMeta && <span className="block text-xs tabular-nums">{itemMeta}</span>}
          <span className="block text-xs">
            {warning ?? "This removes the item for everyone in your house and notifies roommates."}
          </span>
        </span>
      }
      actions={
        <>
          <Button size="lg" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button size="lg" destructive disabled={busy} onClick={() => void onConfirm()}>
            {busy ? "Deleting..." : confirmLabel}
          </Button>
        </>
      }
    />
  );
}
