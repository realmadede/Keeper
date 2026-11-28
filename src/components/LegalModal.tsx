import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SoftButton } from "./LightControls";

export type LegalDocType = "terms" | "privacy";

interface LegalModalProps {
  doc: LegalDocType | null;
  onClose: () => void;
}

export function LegalModal({ doc, onClose }: LegalModalProps) {
  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doc, onClose]);

  if (!doc) return null;

  const isTerms = doc === "terms";

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-stone-900/40 backdrop-blur-xs p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-[440px] max-h-[85dvh] flex flex-col rounded-[20px] border border-stone-900/10 bg-white/95 p-5 shadow-2xl backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[#1C1C1E]">
              {isTerms ? "Terms of Service" : "Privacy Policy"}
            </h2>
            <p className="text-[11px] text-[#8E8E93]">Keeper · Updated November 2026</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-900/10 bg-white text-[#52525B] hover:bg-stone-50 hover:text-[#1C1C1E] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto no-scrollbar space-y-3.5 pr-1 text-xs leading-relaxed text-[#52525B]">
          {isTerms ? (
            <>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">1. What Keeper is</h3>
                <p>
                  Keeper is a shared notebook for roommates and households to record weekly budgets,
                  contributions, bills, and house needs in Tanzanian Shillings (TZS).
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">2. Keeper does not handle money</h3>
                <p>
                  Keeper is not a bank, wallet, or payment service. It never holds cash or sends
                  M-Pesa, bank, or card transfers. Every number in Keeper is entered manually by your
                  household.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">3. Your responsibility</h3>
                <p>
                  Keep your login, PIN, and household invite key private, and enter honest figures.
                  Edits, deletions, and budget changes are logged in your household Activity Log so
                  everyone can see what changed. Settling money between roommates is up to your
                  household.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">4. Lost phones, backups &amp; leaving</h3>
                <p>
                  If a phone is lost or stolen, sign in on another device and tap{" "}
                  <strong className="font-medium text-[#1C1C1E]">Sign out others</strong> in Account,
                  or ask a house admin to remove the member in House. If you export an encrypted{" "}
                  <code className="font-mono text-[11px]">.keeper</code> backup, keep your passphrase
                  safe — we cannot recover a forgotten passphrase.
                </p>
                <p className="mt-1.5">
                  You can leave your household or delete your account anytime in{" "}
                  <strong className="font-medium text-[#1C1C1E]">Account → Danger zone &amp; data</strong>.
                  Past entries stay in the shared ledger so your roommates&apos; totals stay accurate.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">5. Service availability</h3>
                <p>
                  Keeper is provided as-is. We work to keep it fast and reliable, but we cannot
                  guarantee zero downtime or take responsibility for disputes between roommates. For
                  help, email{" "}
                  <span className="font-medium text-[#1C1C1E]">bagomwaraphael@gmail.com</span>.
                </p>
              </section>
            </>
          ) : (
            <>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">1. What we store</h3>
                <p>
                  Keeper stores only what your household needs to run: your display name, email
                  address, avatar color, household membership, transactions, house needs, bills,
                  activity log entries, and PDF statement verification codes (
                  <code className="font-mono text-[11px]">KPR-XXXX-XXXX</code>).
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">2. Who can see your data</h3>
                <p>
                  Your records live in Supabase PostgreSQL with Row-Level Security turned on for
                  every table. Only signed-in members of your own household can view your ledger,
                  activity log, or verify your household&apos;s PDF statements. People in other
                  households cannot see or verify your records.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">3. What stays only on your phone</h3>
                <p>
                  Your 4-digit app PIN hash, auto-lock timer, fingerprint/face setting, text size,
                  alert preferences, and offline cache stay on your device only. When you scan a PDF
                  QR code using your camera or a screenshot, scanning happens locally on your device
                  — Keeper never uploads your camera feed or photos. Encrypted{" "}
                  <code className="font-mono text-[11px]">.keeper</code> backups are locked on your
                  device with AES-256-GCM before saving.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">4. No ads, no tracking</h3>
                <p>
                  Keeper has no ads, no third-party analytics trackers, and never sells or shares your
                  data with marketers. Local storage is used only for your sign-in session, offline
                  cache, and device settings.
                </p>
              </section>
              <section>
                <h3 className="font-semibold text-[#1C1C1E] mb-1">5. Your controls &amp; contact</h3>
                <p>
                  From the <strong className="font-medium text-[#1C1C1E]">Account</strong> tab you
                  can edit your profile, change your password, sign out other devices, save an
                  encrypted backup, clear local cache, leave your house, or permanently delete your
                  account. From <strong className="font-medium text-[#1C1C1E]">Ledger</strong> you
                  can export verified PDF statements. Questions? Email{" "}
                  <span className="font-medium text-[#1C1C1E]">bagomwaraphael@gmail.com</span>.
                </p>
              </section>
            </>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-stone-900/[0.06] shrink-0">
          <SoftButton
            variant="filled"
            onClick={onClose}
            className="w-full !h-10 text-xs font-medium"
          >
            Got it
          </SoftButton>
        </div>
      </div>
    </div>,
    document.body,
  );
}
