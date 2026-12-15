import { useEffect, useRef, useState, type FormEvent } from "react";
import { Glass } from "glisse";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, Mail, User } from "lucide-react";
import { KeeperLogo } from "./KeeperLogo";
import { LegalModal, type LegalDocType } from "./LegalModal";
import { SoftButton, SoftInput, SoftSegmented } from "./LightControls";
import {
  createGoogleNoncePair,
  GOOGLE_CLIENT_ID,
  loadGoogleIdentityScript,
} from "../lib/googleIdentity";
import { getLastAuthMethod } from "../lib/security";

interface AuthScreenProps {
  isSupabaseReady: boolean;
  initialMode?: "signin" | "signup";
  passwordRecoveryMode?: boolean;
  pendingInviteCode?: string | null;
  error: string | null;
  onBack?: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (fullName: string, email: string, password: string) => Promise<void>;
  onSignInWithGoogle: () => Promise<void>;
  onSignInWithGoogleIdToken?: (idToken: string, nonce: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onUpdatePassword: (newPassword: string) => Promise<void>;
  onEnterDemo: () => void;
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.07.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.25 14.27a7.21 7.21 0 0 1 0-4.54v-3.1H1.25a12 12 0 0 0 0 10.74l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.25 6.63l4 3.1c.95-2.85 3.61-4.96 6.75-4.96Z"
      />
    </svg>
  );
}

export function AuthScreen({
  initialMode = "signin",
  passwordRecoveryMode = false,
  pendingInviteCode,
  error,
  onBack,
  onSignIn,
  onSignUp,
  onSignInWithGoogle,
  onSignInWithGoogleIdToken,
  onResetPassword,
  onUpdatePassword,
  onEnterDemo,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">(initialMode);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [gisReady, setGisReady] = useState(false);
  const [lastAuthMethod] = useState(() => getLastAuthMethod());
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const [confirmInvalid, setConfirmInvalid] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const passwordWrapRef = useRef<HTMLDivElement | null>(null);
  const confirmWrapRef = useRef<HTMLDivElement | null>(null);
  const useGis = Boolean(GOOGLE_CLIENT_ID && onSignInWithGoogleIdToken);

  const shakeField = (el: HTMLElement | null) => {
    if (el) {
      el.classList.remove("keeper-shake");
      void el.offsetWidth;
      el.classList.add("keeper-shake");
    }
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate([30, 25, 30]);
      }
    } catch {
      // Ignore unsupported vibration environments
    }
  };

  useEffect(() => {
    if (!useGis || passwordRecoveryMode || mode === "forgot" || !onSignInWithGoogleIdToken) {
      return;
    }
    let cancelled = false;
    setGisReady(false);

    void (async () => {
      try {
        const [gis, { rawNonce, hashedNonce }] = await Promise.all([
          loadGoogleIdentityScript(),
          createGoogleNoncePair(),
        ]);
        if (cancelled || !googleBtnRef.current) return;

        gis.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: hashedNonce,
          ux_mode: "popup",
          callback: (response) => {
            if (!response.credential) {
              setLocalError("Google sign-in was cancelled.");
              return;
            }
            setLocalError(null);
            setErrorDismissed(false);
            setGoogleSubmitting(true);
            void onSignInWithGoogleIdToken(response.credential, rawNonce)
              .catch(() => {
                // Error surfaced via store
              })
              .finally(() => {
                setGoogleSubmitting(false);
              });
          },
        });

        googleBtnRef.current.innerHTML = "";
        gis.renderButton(googleBtnRef.current, {
          theme: "outline",
          size: "large",
          shape: "rectangular",
          text: mode === "signup" ? "signup_with" : "signin_with",
          width: Math.min(360, googleBtnRef.current.clientWidth || 356),
          logo_alignment: "center",
        });
        setGisReady(true);
      } catch {
        if (!cancelled) setGisReady(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [useGis, passwordRecoveryMode, mode, onSignInWithGoogleIdToken]);

  const handleGoogleAuth = async () => {
    setLocalError(null);
    setErrorDismissed(false);
    if (mode === "signup" && !acceptedTerms) {
      setLocalError("Please agree to the Terms of Service and Privacy Policy first.");
      return;
    }
    setGoogleSubmitting(true);
    try {
      await onSignInWithGoogle();
    } catch {
      // Error surfaced via store
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const passwordsMatch =
    confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch =
    confirmPassword.length > 0 && password !== confirmPassword;

  const handleModeChange = (next: string) => {
    setMode(next as "signin" | "signup");
    setLocalError(null);
    setErrorDismissed(true);
    setPasswordInvalid(false);
    setConfirmInvalid(false);
    setResetSent(false);
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setErrorDismissed(false);
    setPasswordInvalid(false);
    setConfirmInvalid(false);

    if (passwordRecoveryMode) {
      if (password.length < 6) {
        setLocalError("Password must be at least 6 characters.");
        setPasswordInvalid(true);
        shakeField(passwordWrapRef.current);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError("Passwords do not match. Please type your new password again.");
        setConfirmInvalid(true);
        shakeField(confirmWrapRef.current);
        return;
      }
      setSubmitting(true);
      try {
        await onUpdatePassword(password);
      } catch {
        setPasswordInvalid(true);
        shakeField(passwordWrapRef.current);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "forgot") {
      setSubmitting(true);
      try {
        await onResetPassword(email);
        setResetSent(true);
      } catch {
        // Error surfaced via store
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "signup" && password.length < 6) {
      setLocalError("Password must be at least 6 characters.");
      setPasswordInvalid(true);
      shakeField(passwordWrapRef.current);
      return;
    }

    if (mode === "signup" && password !== confirmPassword) {
      setLocalError("Passwords do not match. Please type your chosen password again.");
      setConfirmInvalid(true);
      shakeField(confirmWrapRef.current);
      return;
    }

    if (mode === "signup" && !acceptedTerms) {
      setLocalError("Please agree to the Terms of Service and Privacy Policy to create an account.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        await onSignIn(email, password);
      } else {
        await onSignUp(fullName, email, password);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (mode === "signin") {
        if (/invalid login credentials|invalid credentials|wrong password|incorrect/i.test(msg)) {
          setLocalError("Incorrect email or password. Please try again.");
          setPasswordInvalid(true);
          shakeField(passwordWrapRef.current);
        } else if (/password/i.test(msg)) {
          setPasswordInvalid(true);
          shakeField(passwordWrapRef.current);
        }
      } else if (/password/i.test(msg)) {
        setPasswordInvalid(true);
        shakeField(passwordWrapRef.current);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError ?? (errorDismissed ? null : error);

  return (
    <div className="min-h-dvh flex items-center justify-center px-4 py-10 sm:px-6 lg:px-12">
      <div className="w-full max-w-[420px] lg:max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Desktop Brand Showcase Panel */}
        <div className="hidden lg:flex lg:col-span-6 flex-col space-y-6 pr-4">
          <div className="flex items-center gap-3">
            <KeeperLogo size={48} className="drop-shadow-[0_10px_22px_rgba(28,28,30,0.16)]" />
            <div>
              <div className="text-xl font-semibold tracking-tight text-[#1C1C1E]">Keeper</div>
              <div className="text-xs text-[#52525B]">Shared household finances</div>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-3xl font-semibold tracking-tight text-[#1C1C1E] leading-[1.15]">
              Every contribution, bill, and payback in one calm workspace.
            </h2>
            <p className="text-sm leading-relaxed text-[#52525B]">
              Track weekly roommate shares, split recurring bills, log partial paybacks, and export
              verifiable PDF statements from any browser or phone.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <Glass className="rounded-2xl p-4 space-y-1">
              <div className="text-xs font-semibold text-[#1C1C1E]">Live household sync</div>
              <p className="text-[11px] leading-relaxed text-[#52525B]">
                Instant updates across every roommate&apos;s phone and browser.
              </p>
            </Glass>
            <Glass className="rounded-2xl p-4 space-y-1">
              <div className="text-xs font-semibold text-[#1C1C1E]">Fair split tracking</div>
              <p className="text-[11px] leading-relaxed text-[#52525B]">
                House cash, own-pocket expenses, and partial payback history.
              </p>
            </Glass>
          </div>
        </div>

        {/* Auth Form Card */}
        <div className="lg:col-span-6 w-full max-w-[420px] mx-auto space-y-5">
        {onBack && !passwordRecoveryMode && (
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              About Keeper
            </button>
          </div>
        )}

        {/* Brand Header */}
        <div className="text-center">
          <KeeperLogo
            size={56}
            className="mx-auto mb-3 drop-shadow-[0_8px_18px_rgba(28,28,30,0.14)]"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-[#1C1C1E]">Keeper</h1>
          <p className="mt-1 text-xs text-[#52525B]">
            One household, one shared budget, complete transparency.
          </p>
          {pendingInviteCode && !passwordRecoveryMode && (
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-stone-900/10 bg-white px-3 py-1 text-xs font-medium text-[#8F703F]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#C6A87C]" />
              <span>Joining household code</span>
              <span className="font-mono font-semibold text-[#1C1C1E]">{pendingInviteCode}</span>
            </div>
          )}
        </div>

        <div className="rounded-[20px] border border-stone-900/[0.08] bg-white/95 p-5 shadow-[0_8px_28px_rgba(28,28,30,0.06)] backdrop-blur-md">
          {passwordRecoveryMode ? (
            <div className="mb-4">
              <h2 className="text-base font-semibold text-[#1C1C1E]">Set new password</h2>
              <p className="text-xs text-[#52525B] mt-0.5">
                Choose a new password for your Keeper account
              </p>
            </div>
          ) : mode === "forgot" ? (
            <div className="mb-4">
              <button
                type="button"
                onClick={() => handleModeChange("signin")}
                className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </button>
              <h2 className="text-base font-semibold text-[#1C1C1E]">Reset password</h2>
              <p className="text-xs text-[#52525B] mt-0.5">
                Enter your email to receive a password reset link
              </p>
            </div>
          ) : (
            <div className="mb-5">
              <SoftSegmented
                value={mode}
                onValueChange={handleModeChange}
                items={[
                  { value: "signin", label: "Sign in" },
                  { value: "signup", label: "Create account" },
                ]}
              />
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {!passwordRecoveryMode && mode === "signup" && (
              <div>
                <label className="block text-xs font-medium text-[#52525B] mb-1">Full name</label>
                <SoftInput
                  type="text"
                  placeholder="Amani Juma"
                  value={fullName}
                  onValueChange={setFullName}
                  icon={<User className="h-4 w-4" />}
                  required
                />
              </div>
            )}

            {!passwordRecoveryMode && (
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-[#52525B]">Email</label>
                  {mode === "signin" && lastAuthMethod === "email" && (
                    <span className="inline-flex items-center rounded-full border border-[#C6A87C]/40 bg-[#C6A87C]/15 px-2 py-0.5 text-[10px] font-semibold text-[#8F703F]">
                      Last used
                    </span>
                  )}
                </div>
                <SoftInput
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onValueChange={(v) => {
                    setEmail(v);
                    if (localError) setLocalError(null);
                    if (!errorDismissed) setErrorDismissed(true);
                    if (passwordInvalid) setPasswordInvalid(false);
                  }}
                  icon={<Mail className="h-4 w-4" />}
                  required
                />
              </div>
            )}

            {(passwordRecoveryMode || mode !== "forgot") && (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-medium text-[#52525B]">
                    {passwordRecoveryMode ? "New password" : "Password"}
                  </label>
                  {!passwordRecoveryMode && mode === "signin" && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode("forgot");
                        setLocalError(null);
                        setPasswordInvalid(false);
                        setConfirmInvalid(false);
                        setResetSent(false);
                      }}
                      className="text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div
                  ref={passwordWrapRef}
                  onAnimationEnd={(e) => {
                    if (e.animationName === "keeper-pin-shake") {
                      e.currentTarget.classList.remove("keeper-shake");
                    }
                  }}
                  className="relative"
                >
                  <SoftInput
                    type={showPassword ? "text" : "password"}
                    placeholder={
                      passwordRecoveryMode || mode === "signup"
                        ? "Min. 6 characters"
                        : "Password"
                    }
                    value={password}
                    aria-invalid={passwordInvalid || undefined}
                    onValueChange={(v) => {
                      setPassword(v);
                      if (localError) setLocalError(null);
                      if (!errorDismissed) setErrorDismissed(true);
                      if (passwordInvalid) setPasswordInvalid(false);
                    }}
                    icon={<KeyRound className={`h-4 w-4 ${passwordInvalid ? "text-rose-500" : ""}`} />}
                    className={`!pr-11 ${
                      passwordInvalid
                        ? "!border-rose-500 focus-within:!border-rose-600 focus-within:!ring-rose-500/15"
                        : ""
                    }`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#8E8E93] transition-colors hover:bg-stone-900/5 hover:text-[#1C1C1E] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {(passwordRecoveryMode || mode === "signup") && (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-medium text-[#52525B]">
                    Confirm password
                  </label>
                  {passwordsMatch && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <Check className="h-3 w-3" />
                      Matches
                    </span>
                  )}
                  {passwordsMismatch && (
                    <span className="text-xs font-medium text-rose-700">Does not match</span>
                  )}
                </div>
                <div
                  ref={confirmWrapRef}
                  onAnimationEnd={(e) => {
                    if (e.animationName === "keeper-pin-shake") {
                      e.currentTarget.classList.remove("keeper-shake");
                    }
                  }}
                  className="relative"
                >
                  <SoftInput
                    type={showConfirmPassword ? "text" : "password"}
                    placeholder="Repeat password"
                    value={confirmPassword}
                    aria-invalid={confirmInvalid || undefined}
                    onValueChange={(v) => {
                      setConfirmPassword(v);
                      if (localError) setLocalError(null);
                      if (!errorDismissed) setErrorDismissed(true);
                      if (confirmInvalid) setConfirmInvalid(false);
                    }}
                    icon={<KeyRound className={`h-4 w-4 ${confirmInvalid ? "text-rose-500" : ""}`} />}
                    className={`!pr-11 ${
                      confirmInvalid
                        ? "!border-rose-500 focus-within:!border-rose-600 focus-within:!ring-rose-500/15"
                        : ""
                    }`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                    }
                    className="absolute right-2 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#8E8E93] transition-colors hover:bg-stone-900/5 hover:text-[#1C1C1E] cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {!passwordRecoveryMode && mode === "signup" && (
              <div className="flex items-start gap-2.5 rounded-xl border border-stone-900/[0.08] bg-[#F6F5F2] px-3 py-2.5">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={acceptedTerms}
                  aria-label="Agree to Terms of Service and Privacy Policy"
                  onClick={() => {
                    setAcceptedTerms((prev) => !prev);
                    if (localError) setLocalError(null);
                  }}
                  className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors cursor-pointer ${
                    acceptedTerms
                      ? "border-[#1C1C1E] bg-[#1C1C1E] text-white"
                      : "border-stone-300 bg-white text-transparent hover:border-stone-500"
                  }`}
                >
                  <Check className="h-3 w-3" strokeWidth={2.5} />
                </button>
                <p className="text-xs leading-snug text-[#52525B]">
                  I agree to the{" "}
                  <button
                    type="button"
                    onClick={() => setLegalDoc("terms")}
                    className="font-medium text-[#1C1C1E] underline underline-offset-2 hover:text-[#8F703F] cursor-pointer"
                  >
                    Terms of Service
                  </button>{" "}
                  and{" "}
                  <button
                    type="button"
                    onClick={() => setLegalDoc("privacy")}
                    className="font-medium text-[#1C1C1E] underline underline-offset-2 hover:text-[#8F703F] cursor-pointer"
                  >
                    Privacy Policy
                  </button>
                </p>
              </div>
            )}

            {resetSent && mode === "forgot" && (
              <div className="rounded-xl border border-emerald-700/20 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-800">
                Password reset link sent to <strong>{email}</strong>
              </div>
            )}

            {displayedError && (
              <div className="rounded-xl border border-rose-700/20 bg-rose-50/70 px-3 py-2 text-xs font-medium text-rose-700">
                {displayedError}
              </div>
            )}

            <SoftButton
              type="submit"
              variant="filled"
              disabled={submitting || (!passwordRecoveryMode && mode === "signup" && !acceptedTerms)}
              className="w-full !h-11 text-sm font-medium"
            >
              {submitting
                ? "Please wait..."
                : passwordRecoveryMode
                  ? "Update password"
                  : mode === "forgot"
                    ? "Send reset link"
                    : mode === "signin"
                      ? "Sign in"
                      : "Create account"}
            </SoftButton>
          </form>

          {/* Continue with Google OAuth */}
          {!passwordRecoveryMode && mode !== "forgot" && (
            <>
              <div className="my-4 flex items-center gap-3">
                <div className="h-px flex-1 bg-stone-900/[0.08]" />
                <span className="text-xs text-[#8E8E93]">or</span>
                <div className="h-px flex-1 bg-stone-900/[0.08]" />
              </div>

              <div className="relative">
                {mode === "signin" && lastAuthMethod === "google" && (
                  <span className="pointer-events-none absolute -top-2.5 right-3 z-20 inline-flex items-center rounded-full border border-[#C6A87C]/45 bg-[#FFFDF9] px-2 py-0.5 text-[10px] font-semibold text-[#8F703F] shadow-xs">
                    Last used
                  </span>
                )}
                {useGis ? (
                  <div className="relative">
                    <div
                      ref={googleBtnRef}
                      className={`flex w-full items-center justify-center ${
                        gisReady ? "min-h-[40px]" : "h-0 overflow-hidden"
                      } ${googleSubmitting || submitting ? "pointer-events-none opacity-60" : ""}`}
                    />
                    {mode === "signup" && !acceptedTerms && gisReady && (
                      <button
                        type="button"
                        onClick={() =>
                          setLocalError(
                            "Please agree to the Terms of Service and Privacy Policy first.",
                          )
                        }
                        aria-label="Agree to terms before signing up with Google"
                        className="absolute inset-0 z-10 cursor-pointer rounded-md bg-transparent"
                      />
                    )}
                    {!gisReady && (
                      <SoftButton
                        type="button"
                        onClick={() => void handleGoogleAuth()}
                        disabled={googleSubmitting || submitting}
                        icon={<GoogleMark />}
                        className="w-full !h-10 text-xs font-medium"
                      >
                        {googleSubmitting
                          ? "Connecting to Google..."
                          : mode === "signup"
                            ? "Sign up with Google"
                            : "Sign in with Google"}
                      </SoftButton>
                    )}
                  </div>
                ) : (
                  <SoftButton
                    type="button"
                    onClick={() => void handleGoogleAuth()}
                    disabled={googleSubmitting || submitting}
                    icon={<GoogleMark />}
                    className="w-full !h-10 text-xs font-medium"
                  >
                    {googleSubmitting
                      ? "Connecting to Google..."
                      : mode === "signup"
                        ? "Sign up with Google"
                        : "Sign in with Google"}
                  </SoftButton>
                )}
              </div>
            </>
          )}

          {/* Demo Mode preview always accessible */}
          {!passwordRecoveryMode && mode !== "forgot" && (
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={onEnterDemo}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#1C1C1E] transition-colors cursor-pointer"
              >
                <span>Preview demo household</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
      </div>

      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
    </div>
  );
}
