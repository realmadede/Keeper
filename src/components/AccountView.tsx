import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Button, Dialog, Input } from "glisse";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  DoorOpen,
  Download,
  FileCheck2,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  RefreshCw,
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
import {
  checkBiometricAvailable,
  isBiometricsEnabled,
  setBiometricsEnabled,
  verifyBiometricIdentity,
} from "../lib/biometrics";
import { getInitials } from "../lib/format";
import {
  isNotificationsEnabled,
  isNotificationSupported,
  requestNotificationPermission,
  scheduleBillReminders,
  setNotificationsEnabled,
} from "../lib/notifications";
import {
  registerRemotePushForUser,
  unregisterCurrentPushDevice,
} from "../lib/pushNotifications";
import type { UpdateReleaseInfo } from "../lib/appUpdater";
import { clearHouseholdSnapshot } from "../lib/offlineQueue";
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from "../lib/theme";
import type { Profile, RecurringBill } from "../types";
import { LegalModal, type LegalDocType } from "./LegalModal";
import { SoftButton, SoftInput, SoftSegmented } from "./LightControls";
import { MaskedSecretInput } from "./MaskedSecretInput";
import {
  getPinLockDelaySeconds,
  getStoredPinHash,
  hashPin,
  setPinLockDelaySeconds,
  setStoredPinHash,
  type PinLockDelaySeconds,
} from "./PinLockScreen";
import { SupportAndAboutCard, type AppFeedbackInput } from "./SupportAndAboutCard";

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
  bills: RecurringBill[];
  isDemoMode: boolean;
  pendingSyncCount?: number;
  onSyncNow?: () => Promise<void>;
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
  onPinHashChange: (hash: string | null) => void;
  onOpenUpdate?: (info: UpdateReleaseInfo) => void;
}

export function AccountView({
  profile,
  householdName,
  memberRole = "member",
  bills,
  isDemoMode,
  pendingSyncCount = 0,
  onSyncNow,
  onUpdateProfile,
  onUpdatePassword,
  onLeaveHousehold,
  onDeleteAccount,
  onSignOut,
  onSignOutOtherDevices,
  onExportEncryptedBackup,
  onRestoreBackup,
  onSubmitFeedback,
  onPinHashChange,
  onOpenUpdate,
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

  const [signOutWarning, setSignOutWarning] = useState(false);
  const [syncingBeforeSignOut, setSyncingBeforeSignOut] = useState(false);

  const [dangerZoneOpen, setDangerZoneOpen] = useState(false);
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string | null>(null);
  const [confirmLeaveHouse, setConfirmLeaveHouse] = useState(false);
  const [leavingHouse, setLeavingHouse] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  // Optional App PIN Lock, Biometrics & Notifications state
  const [hasPin, setHasPin] = useState(() => Boolean(getStoredPinHash()));
  const [lockDelaySec, setLockDelaySec] = useState<PinLockDelaySeconds>(() =>
    getPinLockDelaySeconds(),
  );
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinInvalidField, setPinInvalidField] = useState<"pin" | "confirm" | null>(null);
  const [pinShake, setPinShake] = useState(0);
  const [pinConfirmShake, setPinConfirmShake] = useState(0);
  const [pinSavedMsg, setPinSavedMsg] = useState<string | null>(null);

  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricsOn, setBiometricsOn] = useState(() => isBiometricsEnabled());
  const [bioMsg, setBioMsg] = useState<string | null>(null);

  const [notifsOn, setNotifsOn] = useState(() => isNotificationsEnabled());
  const [notifStatus, setNotifStatus] = useState<string | null>(null);
  const canUseNotifications = isNotificationSupported();

  // Phone transfer & stolen-phone safety state
  const [confirmSignOutOthers, setConfirmSignOutOthers] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const [othersSignedOutMsg, setOthersSignedOutMsg] = useState<string | null>(null);
  const [othersError, setOthersError] = useState<string | null>(null);

  const [transferOpen, setTransferOpen] = useState(false);
  const [syncingTransfer, setSyncingTransfer] = useState(false);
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

  const [confirmWipeSignOut, setConfirmWipeSignOut] = useState(false);
  const [wipingPhone, setWipingPhone] = useState(false);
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
    let active = true;
    void checkBiometricAvailable().then((avail) => {
      if (active) setBiometricAvailable(avail);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleBiometrics = async () => {
    setBioMsg(null);
    if (biometricsOn) {
      setBiometricsEnabled(false);
      setBiometricsOn(false);
      setBioMsg("Fingerprint / face unlock turned off");
      setTimeout(() => setBioMsg(null), 2200);
      return;
    }
    const verified = await verifyBiometricIdentity();
    if (!verified) {
      setBioMsg("Fingerprint or face check cancelled");
      return;
    }
    setBiometricsEnabled(true);
    setBiometricsOn(true);
    setBioMsg("Fingerprint or face unlock turned on");
    setTimeout(() => setBioMsg(null), 2400);
  };

  const handleSavePin = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinInvalidField(null);
    if (!/^\d{4}$/.test(pinInput)) {
      setPinError("Enter a 4-digit PIN.");
      setPinInvalidField("pin");
      setPinShake((c) => c + 1);
      return;
    }
    if (pinInput !== pinConfirm) {
      setPinError("PINs do not match.");
      setPinInvalidField("confirm");
      setPinConfirmShake((c) => c + 1);
      return;
    }
    const hashed = await hashPin(pinInput);
    setStoredPinHash(hashed);
    onPinHashChange(hashed);
    setHasPin(true);
    setShowPinForm(false);
    setPinInput("");
    setPinConfirm("");
    setPinSavedMsg("4-digit PIN enabled");
    setTimeout(() => setPinSavedMsg(null), 2400);
  };

  const handleRemovePin = () => {
    setStoredPinHash(null);
    onPinHashChange(null);
    setHasPin(false);
    setBiometricsEnabled(false);
    setBiometricsOn(false);
    setShowPinForm(false);
    setPinSavedMsg("PIN lock turned off");
    setTimeout(() => setPinSavedMsg(null), 2400);
  };

  const handleToggleNotifications = async () => {
    setNotifStatus(null);
    if (notifsOn) {
      setNotificationsEnabled(false);
      setNotifsOn(false);
      if (!isDemoMode) {
        await unregisterCurrentPushDevice(profile.id);
      }
      setNotifStatus("Alerts turned off");
      setTimeout(() => setNotifStatus(null), 2200);
      return;
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
      setNotifStatus("Permission denied in device settings");
      return;
    }
    setNotificationsEnabled(true);
    setNotifsOn(true);
    await scheduleBillReminders(bills);
    if (!isDemoMode) {
      await registerRemotePushForUser(profile.id, { requestPermission: true });
    }
    setNotifStatus("Alerts enabled for entries, edits, bills & contribution reminders");
    setTimeout(() => setNotifStatus(null), 2600);
  };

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

  const handleSignOutClick = () => {
    if (!isDemoMode && pendingSyncCount > 0) {
      setSignOutWarning(true);
      return;
    }
    void onSignOut();
  };

  const handleSyncBeforeSignOut = async () => {
    if (!onSyncNow) return;
    setSyncingBeforeSignOut(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingBeforeSignOut(false);
    }
  };

  const handleClearLocalCache = () => {
    clearHouseholdSnapshot(profile.id);
    setCacheClearedMsg("Saved copy on this phone cleared");
    setTimeout(() => setCacheClearedMsg(null), 2400);
  };

  const handleSignOutOthers = async () => {
    setOthersError(null);
    setOthersSignedOutMsg(null);
    setSigningOutOthers(true);
    try {
      await onSignOutOtherDevices();
      setConfirmSignOutOthers(false);
      setOthersSignedOutMsg("All other phones have been logged out");
      setTimeout(() => setOthersSignedOutMsg(null), 3500);
    } catch (err) {
      setOthersError(err instanceof Error ? err.message : "Could not log out other phones.");
    } finally {
      setSigningOutOthers(false);
    }
  };

  const handleSyncForTransfer = async () => {
    if (!onSyncNow) return;
    setSyncingTransfer(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingTransfer(false);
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

  const handleWipeAndSignOut = async () => {
    setWipingPhone(true);
    try {
      clearHouseholdSnapshot(profile.id);
      setStoredPinHash(null);
      onPinHashChange(null);
      setBiometricsEnabled(false);
      await onSignOut();
    } finally {
      setWipingPhone(false);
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

      {/* Grouped App Settings: Text Size, PIN Lock, Fingerprint/Face & Alerts */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden">
        <div className="px-4 pt-4 pb-2.5">
          <h3 className="text-base font-semibold text-[#1C1C1E]">App settings</h3>
          <p className="text-xs text-[#52525B] mt-0.5">
            Display, lock screen, and alerts on this phone
          </p>
        </div>

        <div className="divide-y divide-stone-900/[0.06] border-t border-stone-900/[0.06]">
          {/* Row 0: Appearance (Light / Dark / System) */}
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
                    Light, dark, or match your phone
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

          {/* Row 1: Text Size (compact when closed, live preview when expanded) */}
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

          {/* Row 2: App PIN Lock + Clean Stacked Auto-Lock Timer */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#52525B]">
                  <Lock className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#1C1C1E]">App PIN lock</div>
                  <div className="text-xs text-[#52525B]">
                    {hasPin ? "On · asks for 4-digit PIN" : "Off · protect Keeper with a PIN"}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {hasPin && (
                  <button
                    type="button"
                    onClick={handleRemovePin}
                    className="h-8 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    Turn off
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowPinForm((v) => !v);
                    setPinError(null);
                    setPinInvalidField(null);
                  }}
                  className="h-8 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white hover:bg-[#2C2C30] cursor-pointer"
                >
                  {showPinForm ? "Cancel" : hasPin ? "Change" : "Set PIN"}
                </button>
              </div>
            </div>

            {pinSavedMsg && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{pinSavedMsg}</span>
              </div>
            )}

            {hasPin && !showPinForm && (
              <div className="rounded-xl bg-[#F6F5F2] p-3 space-y-2">
                <div className="text-xs font-medium text-[#52525B]">Lock automatically after leaving</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 0, label: "Immediately" },
                      { value: 60, label: "1 min" },
                      { value: 300, label: "5 min" },
                    ] as const
                  ).map((opt) => {
                    const active = lockDelaySec === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setLockDelaySec(opt.value);
                          setPinLockDelaySeconds(opt.value);
                        }}
                        className={`h-8 rounded-lg px-2 text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? "bg-[#1C1C1E] text-white"
                            : "border border-stone-900/10 bg-white text-[#52525B] hover:text-[#1C1C1E]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {showPinForm && (() => {
              const hasPinConfirm = pinConfirm.length > 0;
              const pinsMatch = /^\d{4}$/.test(pinInput) && pinInput === pinConfirm;
              return (
                <form
                  noValidate
                  onSubmit={(e) => void handleSavePin(e)}
                  className="rounded-xl bg-[#F6F5F2] p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <MaskedSecretInput
                      numericOnly
                      maxLength={4}
                      placeholder="4-digit PIN"
                      value={pinInput}
                      onValueChange={(v) => {
                        setPinInput(v);
                        if (pinError) setPinError(null);
                        if (pinInvalidField) setPinInvalidField(null);
                      }}
                      allowToggleReveal={false}
                      invalid={pinInvalidField === "pin"}
                      shakeCount={pinShake}
                      ariaLabel="4-digit PIN"
                    />
                    <MaskedSecretInput
                      numericOnly
                      maxLength={4}
                      placeholder="Repeat PIN"
                      value={pinConfirm}
                      onValueChange={(v) => {
                        setPinConfirm(v);
                        if (v.length === 4 && /^\d{4}$/.test(pinInput) && v !== pinInput) {
                          setPinError("PINs do not match.");
                          setPinInvalidField("confirm");
                          setPinConfirmShake((c) => c + 1);
                        } else {
                          if (pinError) setPinError(null);
                          if (pinInvalidField) setPinInvalidField(null);
                        }
                      }}
                      allowToggleReveal={false}
                      invalid={pinInvalidField === "confirm"}
                      shakeCount={pinConfirmShake}
                      ariaLabel="Repeat 4-digit PIN"
                    />
                  </div>
                  {hasPinConfirm && !pinError && (
                    <div
                      className={`flex items-center gap-1.5 text-xs font-medium ${
                        pinsMatch ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {pinsMatch ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>PINs match</span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {pinInput.length < 4 ? "Enter 4 digits first" : "PINs do not match"}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                  {pinError && (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{pinError}</span>
                    </div>
                  )}
                  <SoftButton
                    type="submit"
                    variant="filled"
                    className="w-full !h-10 text-xs font-medium"
                  >
                    Save 4-digit PIN
                  </SoftButton>
                </form>
              );
            })()}
          </div>

          {/* Row 3: Fingerprint / Face Unlock */}
          {hasPin && biometricAvailable && (
            <div className="px-4 py-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
                    <Fingerprint className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">
                      Fingerprint or face unlock
                    </div>
                    <div className="text-xs text-[#52525B]">
                      {biometricsOn
                        ? "On · use fingerprint or face (PIN as backup)"
                        : "Off · unlock faster without typing your PIN"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleBiometrics()}
                  className={`h-8 min-w-[76px] shrink-0 rounded-xl px-3 text-xs font-medium transition-colors cursor-pointer ${
                    biometricsOn
                      ? "bg-[#1C1C1E] text-white"
                      : "border border-stone-900/10 bg-[#F6F5F2] text-[#1C1C1E] hover:bg-stone-200/60"
                  }`}
                >
                  {biometricsOn ? "On" : "Turn on"}
                </button>
              </div>
              {bioMsg && <p className="pl-11 text-xs font-medium text-[#8F703F]">{bioMsg}</p>}
            </div>
          )}

          {/* Row 4: Notifications */}
          {canUseNotifications && (
            <div className="px-4 py-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#52525B]">
                    <Bell className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">Alerts &amp; reminders</div>
                    <div className="text-xs text-[#52525B]">
                      {notifsOn
                        ? "On · alerts for roommate entries, needs & bills"
                        : "Off · get alerts for bills and roommate updates"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleNotifications()}
                  className={`h-8 min-w-[76px] shrink-0 rounded-xl px-3 text-xs font-medium transition-colors cursor-pointer ${
                    notifsOn
                      ? "bg-[#1C1C1E] text-white"
                      : "border border-stone-900/10 bg-[#F6F5F2] text-[#1C1C1E] hover:bg-stone-200/60"
                  }`}
                >
                  {notifsOn ? "On" : "Turn on"}
                </button>
              </div>
              {notifStatus && (
                <p className="pl-11 text-xs font-medium text-[#8F703F]">{notifStatus}</p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Backup & Lost Phone */}
      {!isDemoMode && (
        <section className="rounded-2xl border border-stone-900/[0.08] bg-white overflow-hidden">
          <div className="px-4 pt-4 pb-2.5">
            <h3 className="text-base font-semibold text-[#1C1C1E]">Backup &amp; lost phone</h3>
            <p className="text-xs text-[#52525B] mt-0.5">
              Protect your house if a phone is lost, stolen, or replaced
            </p>
          </div>

          <div className="divide-y divide-stone-900/[0.06] border-t border-stone-900/[0.06]">
            {/* Lost or stolen phone */}
            <div className="px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                    <ShieldAlert className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">Lost or stolen phone?</div>
                    <div className="text-xs text-[#52525B]">
                      Log out all other phones while keeping this one signed in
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
                    Log out Keeper on every other phone right now? This phone stays signed in.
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
                      {signingOutOthers ? "Logging out..." : "Confirm log out"}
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

            {/* Moving to a new phone */}
            <div>
              <button
                type="button"
                onClick={() => setTransferOpen((prev) => !prev)}
                aria-expanded={transferOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#F6F5F2]/60 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F5F2] text-[#8F703F]">
                    <Smartphone className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#1C1C1E]">
                      Moving to a new phone
                    </div>
                    <div className="text-xs text-[#52525B]">
                      Check saved entries, save a backup, and clear this old phone
                    </div>
                  </div>
                </div>
                {transferOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                )}
              </button>

              {transferOpen && (
                <div className="border-t border-stone-900/[0.06] bg-[#F6F5F2]/65 px-4 py-3.5 space-y-4">
                  {/* Step 1 */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[#1C1C1E]">
                      1. Make sure all entries are saved online
                    </div>
                    {pendingSyncCount > 0 ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-700/20 bg-amber-50/90 px-3 py-2.5">
                        <span className="text-xs font-medium text-amber-900">
                          {pendingSyncCount}{" "}
                          {pendingSyncCount === 1 ? "offline entry needs" : "offline entries need"}{" "}
                          to be saved online first.
                        </span>
                        {onSyncNow && (
                          <button
                            type="button"
                            disabled={syncingTransfer}
                            onClick={() => void handleSyncForTransfer()}
                            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${syncingTransfer ? "animate-spin" : ""}`}
                            />
                            {syncingTransfer ? "Saving..." : "Save now"}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>
                          All your records are safely backed up online. Sign in on your new phone
                          and everything will appear automatically.
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Step 2 */}
                  <div className="border-t border-stone-900/[0.06] pt-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-[#1C1C1E]">
                      2. Save a locked backup file (optional)
                    </div>
                    <p className="text-xs text-[#52525B] leading-snug">
                      Save a password-locked copy of your house records to Downloads or Google Drive
                      for extra safety.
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
                        {exportingBackup ? "Locking backup..." : "Save locked backup"}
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

                  {/* Step 3 */}
                  <div className="border-t border-stone-900/[0.06] pt-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-[#1C1C1E]">
                      3. Finish on this old phone
                    </div>
                    <p className="text-xs text-[#52525B] leading-snug">
                      After you are signed in on your new phone, clear Keeper&apos;s saved copy and
                      PIN from this phone and sign out.
                    </p>
                    {confirmWipeSignOut ? (
                      <div className="rounded-xl border border-amber-700/20 bg-amber-50/80 p-3 space-y-2.5">
                        <p className="text-xs font-medium text-amber-900">
                          Clear this phone&apos;s saved copy and PIN, then sign out now?
                        </p>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmWipeSignOut(false)}
                            className="h-8 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-[#52525B] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={wipingPhone}
                            onClick={() => void handleWipeAndSignOut()}
                            className="h-8 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                          >
                            {wipingPhone ? "Clearing..." : "Clear & sign out"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={pendingSyncCount > 0}
                        onClick={() => setConfirmWipeSignOut(true)}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-[#1C1C1E] hover:bg-stone-100 disabled:opacity-45 cursor-pointer"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>
                          {pendingSyncCount > 0
                            ? "Save offline entries first"
                            : "Clear this phone & sign out"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      <SupportAndAboutCard onSubmitFeedback={onSubmitFeedback} onOpenUpdate={onOpenUpdate} />

      {/* Sign Out Section */}
      <section className="rounded-2xl border border-stone-900/[0.08] bg-white p-4 space-y-3">
        {signOutWarning && pendingSyncCount > 0 ? (
          <div className="rounded-xl border border-amber-700/20 bg-amber-50/80 p-3 space-y-2.5">
            <div className="flex items-start gap-2 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <p className="leading-snug">
                You have{" "}
                <strong>
                  {pendingSyncCount} offline{" "}
                  {pendingSyncCount === 1 ? "entry" : "entries"} waiting to save
                </strong>
                . Save online before signing out so your house does not lose them.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSignOutWarning(false)}
                className="h-8 rounded-xl border border-stone-900/10 bg-white px-3 text-xs font-medium text-[#52525B] cursor-pointer"
              >
                Cancel
              </button>
              {onSyncNow && (
                <button
                  type="button"
                  disabled={syncingBeforeSignOut}
                  onClick={() => void handleSyncBeforeSignOut()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#1C1C1E] px-3 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncingBeforeSignOut ? "animate-spin" : ""}`}
                  />
                  {syncingBeforeSignOut ? "Saving..." : "Save now"}
                </button>
              )}
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="h-8 rounded-xl bg-rose-700 px-3 text-xs font-medium text-white hover:bg-rose-800 cursor-pointer"
              >
                Sign out anyway
              </button>
            </div>
          </div>
        ) : (
          <SoftButton
            onClick={handleSignOutClick}
            icon={<LogOut className="h-4 w-4" />}
            className="w-full !h-10 text-xs font-medium"
          >
            {isDemoMode ? "Exit demo" : "Sign out"}
          </SoftButton>
        )}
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
            {/* Clear Saved Phone Copy */}
            {!isDemoMode && (
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#1C1C1E]">
                    Clear saved copy on this phone
                  </div>
                  <div className="text-xs text-[#52525B]">
                    Removes the offline copy on this phone without deleting house records
                  </div>
                  {cacheClearedMsg && (
                    <div className="mt-1 flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{cacheClearedMsg}</span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleClearLocalCache}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-stone-900/10 bg-[#F6F5F2] px-3 text-xs font-medium text-[#1C1C1E] hover:bg-stone-200/60 cursor-pointer"
                >
                  <Database className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            )}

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
                title={isDemoMode ? "Reset demo household?" : `Leave ${householdName ?? "this household"}?`}
                description={
                  isDemoMode
                    ? "This restores the default sample roommates and entries."
                    : "You will need an invite code to rejoin."
                }
                actions={
                  <>
                    <Button size="lg" disabled={leavingHouse} onClick={() => setConfirmLeaveHouse(false)}>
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
