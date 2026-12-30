import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Button, Dialog, Input } from "glisse";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  DoorOpen,
  Download,
  FileCheck2,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  Shield,
  ShieldAlert,
  Smartphone,
  Sun,
  Trash2,
  Type,
  User,
} from "lucide-react";
import { decryptKeeperBackup, type KeeperBackupPayload } from "../lib/backup";
import {
  FONT_SCALE_OPTIONS,
  getFontScaleOption,
  getFontScalePreset,
  setFontScalePreset,
  type FontScalePreset,
} from "../lib/fontScale";
import { getInitials } from "../lib/format";
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from "../lib/theme";
import type { Profile } from "../types";
import { LegalModal, type LegalDocType } from "./LegalModal";
import { SoftButton, SoftInput, SoftSegmented } from "./LightControls";
import { MaskedSecretInput } from "./MaskedSecretInput";
import { SupportAndAboutCard, type AppFeedbackInput } from "./SupportAndAboutCard";

const ANDROID_APK_URL =
  "https://github.com/realmadede/Keeper/releases/latest/download/Keeper.apk";

const AVATAR_SWATCHES = [
  "#BFA377",
  "#3B82F6",
  "#10B981",
  "#F97316",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
  "#334155",
];

interface AccountViewProps {
  profile: Profile;
  householdName?: string;
  memberRole?: "admin" | "member";
  isDemoMode: boolean;
  onUpdateProfile: (fullName: string, avatarColor: string) => Promise<void>;
  onUpdatePassword: (newPassword: string) => Promise<void>;
  onLeaveHousehold: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSignOutOtherDevices: () => Promise<void>;
  onExportEncryptedBackup: (
    passphrase: string,
  ) => Promise<{ filename: string; savedToDownloads: boolean }>;
  onRestoreBackup?: (payload: KeeperBackupPayload) => Promise<{
    restoredTransactions: number;
    restoredNeeds: number;
    restoredBills: number;
  }>;
  onSubmitFeedback: (input: AppFeedbackInput) => Promise<void>;
}

export function AccountView({
  profile,
  householdName,
  memberRole = "member",
  isDemoMode,
  onUpdateProfile,
  onUpdatePassword,
  onLeaveHousehold,
  onDeleteAccount,
  onSignOut,
  onSignOutOtherDevices,
  onExportEncryptedBackup,
  onRestoreBackup,
  onSubmitFeedback,
}: AccountViewProps) {
  const [editingProfile, setEditingProfile] = useState(false);
  const [displayName, setDisplayName] = useState(profile.full_name);
  const [avatarColor, setAvatarColor] = useState(profile.avatar_color);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  const [editingPassword, setEditingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwInvalidField, setPwInvalidField] = useState<"new" | "confirm" | "both" | null>(null);
  const [pwNewShake, setPwNewShake] = useState(0);
  const [pwConfirmShake, setPwConfirmShake] = useState(0);
  const [savingPw, setSavingPw] = useState(false);
  const [pwSaved, setPwSaved] = useState(false);

  const [dangerZoneOpen, setDangerZoneOpen] = useState(false);
  const [confirmLeaveHouse, setConfirmLeaveHouse] = useState(false);
  const [leavingHouse, setLeavingHouse] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  // Active sessions & encrypted household backup state
  const [confirmSignOutOthers, setConfirmSignOutOthers] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const [othersSignedOutMsg, setOthersSignedOutMsg] = useState<string | null>(null);
  const [othersError, setOthersError] = useState<string | null>(null);

  const [backupPanelOpen, setBackupPanelOpen] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState("");
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupPwShake, setBackupPwShake] = useState(0);

  const [verifyBackupOpen, setVerifyBackupOpen] = useState(false);
  const [verifyBackupPass, setVerifyBackupPass] = useState("");
  const [verifyBackupFileText, setVerifyBackupFileText] = useState<string | null>(null);
  const [verifyBackupFileName, setVerifyBackupFileName] = useState<string | null>(null);
  const [verifyingBackup, setVerifyingBackup] = useState(false);
  const [verifiedBackup, setVerifiedBackup] = useState<KeeperBackupPayload | null>(null);
  const [verifyBackupError, setVerifyBackupError] = useState<string | null>(null);
  const [verifyBackupShake, setVerifyBackupShake] = useState(0);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // Appearance (Light / Dark / System)
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());

  // Display text size engine (live preview before apply)
  const [textSizeOpen, setTextSizeOpen] = useState(false);
  const [appliedFontScale, setAppliedFontScale] = useState<FontScalePreset>(() =>
    getFontScalePreset(),
  );
  const [draftFontScale, setDraftFontScale] = useState<FontScalePreset>(() => getFontScalePreset());
  const [fontScaleSavedMsg, setFontScaleSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(profile.full_name);
    setAvatarColor(profile.avatar_color);
  }, [profile.avatar_color, profile.full_name]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await onUpdateProfile(displayName, avatarColor);
      setProfileSaved(true);
      setEditingProfile(false);
      setTimeout(() => setProfileSaved(false), 2200);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwInvalidField(null);
    if (newPassword.length < 6) {
      setPwError("Password must be at least 6 characters.");
      setPwInvalidField("new");
      setPwNewShake((c) => c + 1);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("Passwords do not match.");
      setPwInvalidField("confirm");
      setPwConfirmShake((c) => c + 1);
      return;
    }
    setSavingPw(true);
    try {
      await onUpdatePassword(newPassword);
      setNewPassword("");
      setConfirmPassword("");
      setEditingPassword(false);
      setPwSaved(true);
      setTimeout(() => setPwSaved(false), 2400);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "Could not update password.");
      setPwInvalidField("both");
      setPwNewShake((c) => c + 1);
      setPwConfirmShake((c) => c + 1);
    } finally {
      setSavingPw(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeletingAccount(true);
    try {
      await onDeleteAccount();
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleLeaveHousehold = async () => {
    setLeavingHouse(true);
    try {
      await onLeaveHousehold();
    } finally {
      setLeavingHouse(false);
    }
  };

  const handleSignOutOthers = async () => {
    setOthersError(null);
    setOthersSignedOutMsg(null);
    setSigningOutOthers(true);
    try {
      await onSignOutOtherDevices();
      setConfirmSignOutOthers(false);
      setOthersSignedOutMsg("All other devices have been signed out");
      setTimeout(() => setOthersSignedOutMsg(null), 3500);
    } catch (err) {
      setOthersError(err instanceof Error ? err.message : "Could not sign out other devices.");
    } finally {
      setSigningOutOthers(false);
    }
  };

  const handleExportBackup = async (e: FormEvent) => {
    e.preventDefault();
    setBackupError(null);
    setBackupMsg(null);
    if (backupPassphrase.trim().length < 6) {
      setBackupError("Use at least 6 characters for your backup password.");
      setBackupPwShake((c) => c + 1);
      return;
    }
    setExportingBackup(true);
    try {
      const res = await onExportEncryptedBackup(backupPassphrase);
      setBackupPassphrase("");
      setBackupMsg(
        res.savedToDownloads
          ? `Locked backup saved (${res.filename})`
          : `Locked backup ready (${res.filename})`,
      );
      setTimeout(() => setBackupMsg(null), 4000);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : "Could not create backup file.");
      setBackupPwShake((c) => c + 1);
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelectBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    setVerifyBackupError(null);
    setVerifiedBackup(null);
    if (!file) return;
    try {
      const text = await file.text();
      setVerifyBackupFileText(text);
      setVerifyBackupFileName(file.name);
    } catch {
      setVerifyBackupError("Could not read that file.");
    }
  };

  const handleVerifyBackup = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyBackupError(null);
    setVerifiedBackup(null);
    if (!verifyBackupFileText) {
      setVerifyBackupError("Choose a saved backup file first.");
      return;
    }
    if (!verifyBackupPass) {
      setVerifyBackupError("Enter the backup password.");
      setVerifyBackupShake((c) => c + 1);
      return;
    }
    setVerifyingBackup(true);
    try {
      const payload = await decryptKeeperBackup(verifyBackupFileText, verifyBackupPass);
      setVerifiedBackup(payload);
    } catch {
      setVerifyBackupError("Incorrect backup password. Please try again.");
      setVerifyBackupShake((c) => c + 1);
    } finally {
      setVerifyingBackup(false);
    }
  };

  const handleRestoreVerifiedBackup = async () => {
    if (!verifiedBackup || !onRestoreBackup) return;
    setRestoreError(null);
    setRestoreMsg(null);
    setRestoringBackup(true);
    try {
      const res = await onRestoreBackup(verifiedBackup);
      setConfirmRestoreBackup(false);
      const total = res.restoredTransactions + res.restoredNeeds + res.restoredBills;
      setRestoreMsg(
        total === 0
          ? "Everything in this backup is already in your household."
          : `Restored ${res.restoredTransactions} entries, ${res.restoredNeeds} needs, and ${res.restoredBills} bills.`,
      );
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : "Could not restore backup.");
    } finally {
      setRestoringBackup(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-start">
      <div className="lg:col-span-6 space-y-4 min-w-0">
      {/* My Profile & Account Settings */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
              style={{ backgroundColor: profile.avatar_color }}
            >
              {getInitials(profile.full_name)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#1C1C1E]">
                {profile.full_name}
              </div>
              <div className="truncate text-xs text-[#8E8E93]">{profile.email}</div>
              {householdName && (
                <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-[#F6F5F2] px-2 py-0.5 text-[10px] font-medium text-[#52525B]">
                  <Shield className="h-2.5 w-2.5 text-[#8F703F]" />
                  <span>{memberRole === "admin" ? "Admin" : "Member"}</span>
                  <span>·</span>
                  <span className="truncate max-w-[140px]">{householdName}</span>
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingProfile((prev) => !prev)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-stone-900/10 bg-[#F6F5F2] px-3 text-xs font-medium text-[#1C1C1E] hover:bg-stone-200/60 transition-colors cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" />
            {editingProfile ? "Close" : "Edit"}
          </button>
        </div>

        {profileSaved && (
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Profile updated
          </div>
        )}

        {editingProfile && (
          <form
            onSubmit={(e) => void handleSaveProfile(e)}
            className="rounded-xl border border-stone-900/[0.08] bg-[#F6F5F2] p-3.5 space-y-3"
          >
            <div>
              <label className="block text-xs font-medium text-[#52525B] mb-1">Display name</label>
              <SoftInput
                type="text"
                maxLength={80}
                value={displayName}
                onValueChange={setDisplayName}
                icon={<User className="h-4 w-4" />}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#52525B] mb-1.5">
                Avatar color
              </label>
              <div className="flex flex-wrap gap-2">
                {AVATAR_SWATCHES.map((hex) => {
                  const active = avatarColor.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Select avatar color ${hex}`}
                      onClick={() => setAvatarColor(hex)}
                      className={`flex h-7 w-7 items-center justify-center rounded-full cursor-pointer ${
                        active ? "ring-2 ring-[#1C1C1E] ring-offset-2" : ""
                      }`}
                      style={{ backgroundColor: hex }}
                    >
                      {active && <Check className="h-3.5 w-3.5 text-white" strokeWidth={2.5} />}
                    </button>
                  );
                })}
              </div>
            </div>

            <SoftButton
              type="submit"
              variant="filled"
              disabled={savingProfile}
              className="w-full !h-9 text-xs font-medium"
            >
              {savingProfile ? "Saving..." : "Save profile"}
            </SoftButton>
          </form>
        )}

        {/* Inline Change Password */}
        {!isDemoMode && (
          <div className="border-t border-stone-900/[0.06] pt-3">
            <button
              type="button"
              onClick={() => {
                setEditingPassword((prev) => !prev);
                setPwError(null);
                setPwInvalidField(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {editingPassword ? "Cancel password change" : "Change password"}
            </button>

            {pwSaved && (
              <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Password updated
              </div>
            )}

            {editingPassword && (() => {
              const hasConfirm = confirmPassword.length > 0;
              const pwMatches = newPassword.length >= 6 && newPassword === confirmPassword;
              return (
                <form
                  noValidate
                  onSubmit={(e) => void handleSavePassword(e)}
                  className="mt-2.5 rounded-xl border border-stone-900/[0.08] bg-[#F6F5F2] p-3.5 space-y-2.5"
                >
                  <MaskedSecretInput
                    placeholder="New password (min. 6 characters)"
                    value={newPassword}
                    onValueChange={(v) => {
                      setNewPassword(v);
                      if (pwError) setPwError(null);
                      if (pwInvalidField) setPwInvalidField(null);
                    }}
                    icon={<KeyRound className="h-4 w-4" />}
                    invalid={pwInvalidField === "new" || pwInvalidField === "both"}
                    shakeCount={pwNewShake}
                    ariaLabel="New password"
                  />

                  <MaskedSecretInput
                    placeholder="Repeat new password"
                    value={confirmPassword}
                    onValueChange={(v) => {
                      setConfirmPassword(v);
                      if (pwError) setPwError(null);
                      if (pwInvalidField) setPwInvalidField(null);
                    }}
                    icon={<KeyRound className="h-4 w-4" />}
                    invalid={pwInvalidField === "confirm" || pwInvalidField === "both"}
                    shakeCount={pwConfirmShake}
                    ariaLabel="Repeat new password"
                  />

                  {hasConfirm && !pwError && (
                    <div
                      className={`flex items-center gap-1.5 text-xs font-medium ${
                        pwMatches ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {pwMatches ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Passwords match</span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {newPassword.length < 6
                              ? "Use at least 6 characters"
                              : "Passwords do not match"}
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {pwError && (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{pwError}</span>
                    </div>
                  )}

                  <SoftButton
                    type="submit"
                    variant="filled"
                    disabled={savingPw}
                    className="w-full !h-9 text-xs font-medium"
                  >
                    {savingPw ? "Updating..." : "Update password"}
                  </SoftButton>
                </form>
              );
            })()}
          </div>
        )}

      </section>

      {/* Display Settings (Web-native: Appearance & Text Size) */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden">
        <div className="px-4 pt-4 pb-2.5">
          <h3 className="text-base font-semibold text-[#1C1C1E]">Display</h3>
          <p className="text-xs text-[#52525B] mt-0.5">
            Theme and text size in your browser
          </p>
        </div>

        <div className="divide-y divide-stone-900/[0.06] border-t border-stone-900/[0.06]">
          {/* Appearance (Light / Dark / System) */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
                  {themePref === "dark" ? (
                    <Moon className="h-4 w-4" />
                  ) : themePref === "light" ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Monitor className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#1C1C1E]">Appearance</div>
                  <div className="text-xs text-[#52525B]">
                    Light, dark, or match your system
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-lg bg-[#F6F5F2] px-2.5 py-1 text-xs font-medium capitalize text-[#1C1C1E]">
                {themePref}
              </span>
            </div>
            <SoftSegmented
              value={themePref}
              onValueChange={(v) => {
                const next = v as ThemePreference;
                setThemePref(next);
                setThemePreference(next);
              }}
              items={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
                { value: "system", label: "System" },
              ]}
            />
          </div>

          {/* Text Size (compact when closed, live preview when expanded) */}
          {(() => {
            const appliedOpt = getFontScaleOption(appliedFontScale);
            const draftOpt = getFontScaleOption(draftFontScale);
            const draftIndex = FONT_SCALE_OPTIONS.findIndex((o) => o.id === draftFontScale);
            const hasPendingChange = draftFontScale !== appliedFontScale;
            const px = (base: number) => `${(base * draftOpt.scale).toFixed(1)}px`;

            const handleApplyFontScale = () => {
              const applied = setFontScalePreset(draftFontScale);
              setAppliedFontScale(applied.id);
              setFontScaleSavedMsg(`Text size set to ${applied.label}`);
              setTimeout(() => setFontScaleSavedMsg(null), 2600);
            };

            const handleResetFontScale = () => {
              const applied = setFontScalePreset("normal");
              setAppliedFontScale(applied.id);
              setDraftFontScale(applied.id);
              setFontScaleSavedMsg("Text size reset to Normal");
              setTimeout(() => setFontScaleSavedMsg(null), 2600);
            };

            return (
              <div>
                <button
                  type="button"
                  onClick={() => setTextSizeOpen((v) => !v)}
                  aria-expanded={textSizeOpen}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#F6F5F2]/60 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
                      <Type className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#1C1C1E]">Text size</div>
                      <div className="text-xs text-[#52525B]">
                        Make words and numbers smaller or bigger
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-lg bg-[#F6F5F2] px-2.5 py-1 text-xs font-medium text-[#1C1C1E]">
                      {appliedOpt.label}
                    </span>
                    {textSizeOpen ? (
                      <ChevronUp className="h-4 w-4 text-[#8E8E93]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[#8E8E93]" />
                    )}
                  </div>
                </button>

                {textSizeOpen && (
                  <div className="border-t border-stone-900/[0.06] bg-[#F6F5F2]/65 px-4 py-3.5 space-y-3">
                    {/* Live Preview */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#52525B]">
                          Preview after apply
                        </span>
                        <span className="text-[11px] font-medium text-[#8F703F]">
                          {draftOpt.label} ({draftOpt.percentLabel})
                        </span>
                      </div>
                      <div className="rounded-xl border border-stone-900/[0.08] bg-white p-3 space-y-2.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span style={{ fontSize: px(12) }} className="text-[#52525B] leading-tight">
                            Weekly remaining
                          </span>
                          <span
                            style={{ fontSize: px(18) }}
                            className="font-semibold text-[#1C1C1E] tabular-nums leading-tight"
                          >
                            TZS 45,000
                          </span>
                        </div>
                        <div className="border-t border-stone-900/[0.06] pt-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div
                              style={{ fontSize: px(14) }}
                              className="font-medium text-[#1C1C1E] truncate leading-snug"
                            >
                              Food &amp; Groceries
                            </div>
                            <div
                              style={{ fontSize: px(12) }}
                              className="text-[#8E8E93] truncate leading-snug"
                            >
                              Rice, tomatoes &amp; cooking oil · Today
                            </div>
                          </div>
                          <span
                            style={{ fontSize: px(14) }}
                            className="shrink-0 font-semibold text-[#1C1C1E] tabular-nums"
                          >
                            -TZS 12,000
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Slider + 3 Equal Buttons */}
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-3 px-0.5">
                        <span className="text-xs font-semibold text-[#8E8E93]">A</span>
                        <input
                          type="range"
                          min={0}
                          max={FONT_SCALE_OPTIONS.length - 1}
                          step={1}
                          value={draftIndex >= 0 ? draftIndex : 1}
                          aria-label="Choose Keeper text size"
                          onChange={(e) => {
                            const next = FONT_SCALE_OPTIONS[Number(e.target.value)];
                            if (next) {
                              setDraftFontScale(next.id);
                              setFontScaleSavedMsg(null);
                            }
                          }}
                          className="h-1.5 flex-1 cursor-pointer accent-[#1C1C1E]"
                        />
                        <span className="text-lg font-semibold text-[#1C1C1E]">A</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {FONT_SCALE_OPTIONS.map((opt) => {
                          const selected = draftFontScale === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setDraftFontScale(opt.id);
                                setFontScaleSavedMsg(null);
                              }}
                              className={`h-9 rounded-xl px-2 text-center text-xs font-medium transition-colors cursor-pointer ${
                                selected
                                  ? "bg-[#1C1C1E] text-white"
                                  : "border border-stone-900/10 bg-white text-[#52525B] hover:text-[#1C1C1E]"
                              }`}
                            >
                              {opt.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {fontScaleSavedMsg && (
                      <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{fontScaleSavedMsg}</span>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <SoftButton
                        type="button"
                        variant="filled"
                        disabled={!hasPendingChange}
                        onClick={handleApplyFontScale}
                        className="flex-1 !h-10 text-xs font-medium"
                      >
                        {hasPendingChange
                          ? `Apply ${draftOpt.label} text`
                          : `Using ${draftOpt.label} text`}
                      </SoftButton>
                      {appliedFontScale !== "normal" && (
                        <button
                          type="button"
                          onClick={handleResetFontScale}
                          className="shrink-0 h-10 rounded-xl border border-stone-900/10 bg-white px-3.5 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </section>

      {/* Security & Data (Web-native: Active Sessions & Encrypted Backup) */}
      {!isDemoMode && (
        <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden">
          <div className="px-4 pt-4 pb-2.5">
            <h3 className="text-base font-semibold text-[#1C1C1E]">Security &amp; data</h3>
            <p className="text-xs text-[#52525B] mt-0.5">
              Manage signed-in sessions and encrypted house backups
            </p>
          </div>

          <div className="divide-y divide-stone-900/[0.06] border-t border-stone-900/[0.06]">
            {/* Active Sessions */}
            <div className="px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                    <ShieldAlert className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">Active sessions</div>
                    <div className="text-xs text-[#52525B]">
                      Sign out all other devices while keeping this browser signed in
                    </div>
                  </div>
                </div>
                {!confirmSignOutOthers && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmSignOutOthers(true);
                      setOthersError(null);
                    }}
                    className="h-8 shrink-0 rounded-xl border border-rose-700/20 bg-rose-50/70 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100/70 cursor-pointer"
                  >
                    Log out others
                  </button>
                )}
              </div>

              {confirmSignOutOthers && (
                <div className="rounded-xl border border-rose-700/20 bg-rose-50/70 p-3 space-y-2.5">
                  <p className="text-xs font-medium text-rose-900 leading-snug">
                    Sign out Keeper on every other phone and browser right now? This browser stays
                    signed in.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmSignOutOthers(false)}
                      className="h-8 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-[#52525B] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={signingOutOthers}
                      onClick={() => void handleSignOutOthers()}
                      className="h-8 rounded-xl bg-rose-700 px-3 text-xs font-medium text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
                    >
                      {signingOutOthers ? "Signing out..." : "Confirm sign out"}
                    </button>
                  </div>
                </div>
              )}

              {othersSignedOutMsg && (
                <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{othersSignedOutMsg}</span>
                </div>
              )}
              {othersError && <p className="text-xs font-medium text-rose-700">{othersError}</p>}
            </div>

            {/* Encrypted Household Backup */}
            <div>
              <button
                type="button"
                onClick={() => setBackupPanelOpen((prev) => !prev)}
                aria-expanded={backupPanelOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#F6F5F2]/60 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
                    <Download className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">
                      Household backup
                    </div>
                    <div className="text-xs text-[#52525B]">
                      Download or verify an encrypted .keeper copy of your house
                    </div>
                  </div>
                </div>
                {backupPanelOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                )}
              </button>

              {backupPanelOpen && (
                <div className="border-t border-stone-900/[0.06] bg-[#F6F5F2]/65 px-4 py-3.5 space-y-3">
                  <p className="text-xs text-[#52525B] leading-snug">
                    Download a password-locked copy of your house records to your computer or cloud
                    drive for extra safety.
                  </p>
                  <form noValidate onSubmit={(e) => void handleExportBackup(e)} className="space-y-2.5">
                    <MaskedSecretInput
                      placeholder="Backup password (min. 6 characters)"
                      value={backupPassphrase}
                      onValueChange={(v) => {
                        setBackupPassphrase(v);
                        if (backupError) setBackupError(null);
                      }}
                      icon={<Lock className="h-4 w-4" />}
                      invalid={Boolean(backupError)}
                      shakeCount={backupPwShake}
                      ariaLabel="Backup password"
                    />
                    {backupError && (
                      <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{backupError}</span>
                      </div>
                    )}
                    {backupMsg && (
                      <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{backupMsg}</span>
                      </div>
                    )}
                    <SoftButton
                      type="submit"
                      variant="filled"
                      disabled={exportingBackup}
                      icon={<Download className="h-3.5 w-3.5" />}
                      className="w-full !h-10 text-xs font-medium"
                    >
                      {exportingBackup ? "Locking backup..." : "Download locked backup"}
                    </SoftButton>
                  </form>

                  {/* Check or Restore a saved backup file */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setVerifyBackupOpen((v) => !v);
                        setVerifyBackupError(null);
                        setVerifiedBackup(null);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] cursor-pointer"
                    >
                      <FileCheck2 className="h-3.5 w-3.5" />
                      <span>
                        {verifyBackupOpen ? "Hide backup checker" : "Check a saved backup file"}
                      </span>
                    </button>

                    {verifyBackupOpen && (
                      <form
                        noValidate
                        onSubmit={(e) => void handleVerifyBackup(e)}
                        className="mt-2.5 rounded-xl border border-stone-900/[0.08] bg-white p-3 space-y-2.5"
                      >
                        <input
                          ref={backupFileInputRef}
                          type="file"
                          accept=".keeper,.json,application/json,application/octet-stream"
                          onChange={(e) => void handleSelectBackupFile(e)}
                          className="hidden"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs text-[#52525B]">
                            {verifyBackupFileName ?? "No backup file chosen"}
                          </span>
                          <button
                            type="button"
                            onClick={() => backupFileInputRef.current?.click()}
                            className="h-8 shrink-0 rounded-xl border border-stone-900/10 bg-[#F6F5F2] px-3 text-xs font-medium text-[#1C1C1E] cursor-pointer"
                          >
                            Choose file
                          </button>
                        </div>
                        <MaskedSecretInput
                          placeholder="Enter backup password"
                          value={verifyBackupPass}
                          onValueChange={(v) => {
                            setVerifyBackupPass(v);
                            if (verifyBackupError) setVerifyBackupError(null);
                          }}
                          icon={<Lock className="h-4 w-4" />}
                          invalid={Boolean(verifyBackupError) && Boolean(verifyBackupFileText)}
                          shakeCount={verifyBackupShake}
                          ariaLabel="Backup password"
                        />
                        {verifyBackupError && (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span>{verifyBackupError}</span>
                          </div>
                        )}
                        {verifiedBackup && (
                          <div className="rounded-xl border border-emerald-700/20 bg-emerald-50/80 p-3 text-xs text-emerald-900 space-y-2.5">
                            <div className="space-y-0.5">
                              <div className="font-semibold">
                                Backup verified · {verifiedBackup.household.name}
                              </div>
                              <div>
                                {verifiedBackup.transactions.length} entries ·{" "}
                                {verifiedBackup.needs.length} needs ·{" "}
                                {verifiedBackup.bills.length} bills
                              </div>
                              <div className="text-[11px] text-emerald-800/80">
                                Saved {new Date(verifiedBackup.exportedAt).toLocaleString()}
                              </div>
                            </div>

                            {memberRole === "admin" && onRestoreBackup && (
                              <div className="border-t border-emerald-800/15 pt-2.5 space-y-2">
                                {confirmRestoreBackup ? (
                                  <div className="space-y-2">
                                    <p className="text-xs font-medium text-emerald-950 leading-snug">
                                      Add back any missing entries, needs, or bills from this
                                      backup? Existing records will not be duplicated.
                                    </p>
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRestoreBackup(false)}
                                        className="h-8 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-[#52525B] cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        disabled={restoringBackup}
                                        onClick={() => void handleRestoreVerifiedBackup()}
                                        className="h-8 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                                      >
                                        {restoringBackup ? "Restoring..." : "Confirm restore"}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmRestoreBackup(true);
                                      setRestoreError(null);
                                      setRestoreMsg(null);
                                    }}
                                    className="h-9 w-full rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
                                  >
                                    Restore missing records to house (Admin)
                                  </button>
                                )}
                                {restoreMsg && (
                                  <p className="text-xs font-medium text-emerald-800">
                                    {restoreMsg}
                                  </p>
                                )}
                                {restoreError && (
                                  <p className="text-xs font-medium text-rose-700">
                                    {restoreError}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        <SoftButton
                          type="submit"
                          disabled={verifyingBackup || !verifyBackupFileText}
                          className="w-full !h-9 text-xs font-medium"
                        >
                          {verifyingBackup ? "Checking..." : "Check backup"}
                        </SoftButton>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
      </div>

      <div className="lg:col-span-6 space-y-4 min-w-0">
      {/* Keeper for Android (Web-only native companion card) */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
              <Smartphone className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#1C1C1E]">Keeper for Android</div>
              <div className="text-xs text-[#52525B] leading-snug">
                Get PIN lock, fingerprint unlock, offline access, and push reminders on your phone.
              </div>
            </div>
          </div>
          <a
            href={ANDROID_APK_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white hover:bg-[#2C2C30] transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-[#E4CCA0]" />
            <span>Get APK</span>
          </a>
        </div>
      </section>

      <SupportAndAboutCard onSubmitFeedback={onSubmitFeedback} />

      {/* Sign Out Section */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4">
        <SoftButton
          onClick={() => void onSignOut()}
          icon={<LogOut className="h-4 w-4" />}
          className="w-full !h-10 text-xs font-medium"
        >
          {isDemoMode ? "Exit demo" : "Sign out"}
        </SoftButton>
      </section>

      {/* Collapsed More Account Options */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setDangerZoneOpen((prev) => !prev)}
          aria-expanded={dangerZoneOpen}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors hover:bg-[#F6F5F2]/60 cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#8E8E93]" />
            <span className="text-xs font-medium text-[#52525B]">More account options</span>
          </div>
          {dangerZoneOpen ? (
            <ChevronUp className="h-4 w-4 text-[#8E8E93]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#8E8E93]" />
          )}
        </button>

        {dangerZoneOpen && (
          <div className="divide-y divide-stone-900/[0.06] border-t border-stone-900/[0.06]">
            {/* Leave House */}
            <div className="px-4 py-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#1C1C1E]">
                    {isDemoMode ? "Reset demo household" : "Leave house"}
                  </div>
                  <div className="text-xs text-[#52525B]">
                    {isDemoMode
                      ? "Restore the sample roommates and entries"
                      : "Remove yourself from this shared house"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmLeaveHouse(true)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-rose-700/20 bg-rose-50/60 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100/70 cursor-pointer"
                >
                  <DoorOpen className="h-3.5 w-3.5" />
                  {isDemoMode ? "Reset" : "Leave"}
                </button>
              </div>
              <Dialog
                open={confirmLeaveHouse}
                dismissible={!leavingHouse}
                onOpenChange={(next) => {
                  if (!next && !leavingHouse) setConfirmLeaveHouse(false);
                }}
                title={
                  isDemoMode ? "Reset demo household?" : `Leave ${householdName ?? "this household"}?`
                }
                description={
                  isDemoMode
                    ? "This restores the default sample roommates and entries."
                    : "You will need an invite code to rejoin."
                }
                actions={
                  <>
                    <Button
                      size="lg"
                      disabled={leavingHouse}
                      onClick={() => setConfirmLeaveHouse(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="lg"
                      destructive
                      disabled={leavingHouse}
                      onClick={() => void handleLeaveHousehold()}
                    >
                      {leavingHouse ? "Leaving..." : isDemoMode ? "Confirm reset" : "Confirm leave"}
                    </Button>
                  </>
                }
              />
            </div>

            {/* Delete Account */}
            {!isDemoMode && (
              <div className="px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-rose-700">Delete my account</div>
                    <div className="text-xs text-[#52525B]">
                      Permanently remove your account and profile
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteAccount(true);
                      setDeleteConfirmText("");
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-rose-700/20 bg-rose-50/60 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100/70 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
                <Dialog
                  open={confirmDeleteAccount}
                  dismissible={!deletingAccount}
                  onOpenChange={(next) => {
                    if (!next && !deletingAccount) {
                      setConfirmDeleteAccount(false);
                      setDeleteConfirmText("");
                    }
                  }}
                  title="Delete your Keeper account?"
                  description="This permanently deletes your account and cannot be undone. Type DELETE to confirm."
                  actions={
                    <>
                      <Button
                        size="lg"
                        disabled={deletingAccount}
                        onClick={() => {
                          setConfirmDeleteAccount(false);
                          setDeleteConfirmText("");
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="lg"
                        destructive
                        disabled={
                          deletingAccount || deleteConfirmText.trim().toUpperCase() !== "DELETE"
                        }
                        onClick={() => void handleDeleteAccount()}
                      >
                        {deletingAccount ? "Deleting..." : "Delete account"}
                      </Button>
                    </>
                  }
                >
                  <Input
                    size="lg"
                    value={deleteConfirmText}
                    onValueChange={setDeleteConfirmText}
                    placeholder="Type DELETE"
                    autoCapitalize="characters"
                  />
                </Dialog>
              </div>
            )}
          </div>
        )}
      </section>
      </div>
      </div>

      {/* Quiet Legal Footer */}
      <div className="flex items-center justify-center gap-3 pb-2 text-[11px] text-[#8E8E93]">
        <button
          type="button"
          onClick={() => setLegalDoc("terms")}
          className="hover:text-[#1C1C1E] underline underline-offset-2 transition-colors cursor-pointer"
        >
          Terms of Service
        </button>
        <span>·</span>
        <button
          type="button"
          onClick={() => setLegalDoc("privacy")}
          className="hover:text-[#1C1C1E] underline underline-offset-2 transition-colors cursor-pointer"
        >
          Privacy Policy
        </button>
      </div>

      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
    </div>
  );
}
