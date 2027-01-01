import {
  decryptMessage,
  deriveAuthKey,
  encryptMessage,
  generateEncryptedAESKey,
  importAESKey,
  unwrapRawAESKey,
  wrapRawAESKey,
} from "@/lib/account/crypto";
import { createRecoveryKit, openWithPhrase, type RecoveryKit } from "@/lib/account/recovery";
import {
  clearSession,
  deletePendingRecovery,
  ensureAesKey,
  getPendingRecovery,
  getUser,
  isFirstRun,
  isSignedIn,
  putPendingRecovery,
  setSession,
  type User,
} from "@/lib/account/session";
import { forgetChats } from "@/lib/chat/openedChats";
import { forgetPhotos } from "@/lib/chat/photos";
import { apiJSON } from "@/lib/core/api";
import { HttpError } from "@/lib/core/errors";
import { takeCaptchaToken } from "@/lib/account/captcha";

/** Counted in runes, as the API counts them, so saved names stay within its limit. */
export const NAME_MAX_CHARS = 32;

export const GREETING_NAME_MAX_CHARS = 16;

export function truncateName(name: string, maxChars: number): string {
  const trimmed = name.trim();
  const chars = [...trimmed];
  if (chars.length <= maxChars) return trimmed;
  return chars.slice(0, maxChars).join("").trimEnd() + "…";
}

interface AuthResponse {
  encrypted_aes_key?: string;
  two_factor_required?: boolean;
  challenge?: string;
}

type LoginResult = {
  success: boolean;
  error?: string;
  twoFactorChallenge?: string;
  challengeExpired?: boolean;
};

interface RegisterApiResponse {
  email: string;
}

interface MeResponse {
  id: string;
  email: string;
  display_name: string;
  full_name: string;
  tier: string;
  cancel_at_period_end: boolean;
  onboarding_completed: boolean;
}

// The raw password never leaves the browser; the key envelope returns only after email confirmation or the
// second factor.
export async function register(
  email: string,
  password: string,
): Promise<{ success: boolean; error?: string; email?: string }> {
  try {
    const [{ encryptedAESKey }, authKey, captchaToken] = await Promise.all([
      generateEncryptedAESKey(password),
      deriveAuthKey(email, password),
      takeCaptchaToken(),
    ]);

    const data: RegisterApiResponse = await apiJSON<RegisterApiResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email,
        auth_key: authKey,
        encrypted_aes_key: encryptedAESKey,
        captcha_token: captchaToken,
      }),
    });

    return { success: true, email: data.email };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Registration failed",
    };
  }
}

export async function verifyEmail(
  token: string,
): Promise<{ success: boolean; error?: string; email?: string }> {
  try {
    const data: { email: string } = await apiJSON("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    });

    return { success: true, email: data.email };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Could not confirm your email address",
    };
  }
}

/** The emailed token authenticates public account deletion across devices without a session. */
export async function confirmAccountDeletion(
  token: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiJSON<void>("/api/auth/confirm-account-deletion", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "This link is invalid or has expired.",
    };
  }
}

export async function resendVerificationEmail(
  email: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiJSON("/api/auth/resend-verification", {
      method: "POST",
      body: JSON.stringify({ email, captcha_token: await takeCaptchaToken() }),
    });
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Could not resend the email",
    };
  }
}

export async function login(
  email: string,
  password: string,
  rememberMe: boolean = true,
): Promise<LoginResult> {
  try {
    const authKey = await deriveAuthKey(email, password);
    const data = await apiJSON<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email,
        auth_key: authKey,
        remember_me: rememberMe,
        captcha_token: await takeCaptchaToken(),
      }),
    });

    if (data.two_factor_required && data.challenge) {
      return { success: false, twoFactorChallenge: data.challenge };
    }
    return await completeLogin(data, password, rememberMe, authKey);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Sign-in failed",
    };
  }
}

export async function currentAuthKey(password: string): Promise<string> {
  const email = getUser()?.email;
  if (!email) throw new Error("Not authenticated");
  return deriveAuthKey(email, password);
}

type TwoFactorMethod = "app" | "backup" | "email";

/** One field takes a code from the app or a backup code, and only the first is six digits. */
export function secondFactor(typed: string): { code: string; method: TwoFactorMethod } {
  const code = typed.replace(/\s/g, "");
  return { code, method: /^\d{6}$/.test(code) ? "app" : "backup" };
}

export function maskEmail(email: string): string {
  const [name, domain] = email.trim().split("@");
  if (!name || !domain) return email;
  return `${name[0]}•••@${domain}`;
}

/** Email recovery also disables two-factor; the password unwraps AES locally and is never sent here. */
export async function loginWithCode(
  challenge: string,
  code: string,
  password: string,
  rememberMe: boolean,
  method: TwoFactorMethod,
): Promise<LoginResult> {
  try {
    const data = await apiJSON<AuthResponse>("/api/auth/login/2fa", {
      method: "POST",
      body: JSON.stringify({ challenge, code, method }),
    });
    return await completeLogin(data, password, rememberMe);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Sign-in failed",
      challengeExpired: error instanceof HttpError && error.status === 410,
    };
  }
}

export async function sendLoginEmailCode(
  challenge: string,
): Promise<{ success: boolean; error?: string; challengeExpired?: boolean }> {
  try {
    await apiJSON<void>("/api/auth/login/2fa/email", {
      method: "POST",
      body: JSON.stringify({ challenge }),
    });
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Couldn't send the code",
      challengeExpired: error instanceof HttpError && error.status === 410,
    };
  }
}

async function completeLogin(
  data: AuthResponse,
  password: string,
  rememberMe: boolean,
  authKey?: string,
): Promise<LoginResult> {
  if (!data.encrypted_aes_key) {
    return { success: false, error: "Unexpected response from the server" };
  }

  // Keep the session key non-extractable and raw key bytes limited to this call.
  const rawKey = await unwrapRawAESKey(password, data.encrypted_aes_key);
  try {
    const aesKey = await importAESKey(rawKey);
    const userData = await getMeData();
    await setSession(userData, aesKey, rememberMe);
    if (isFirstRun(userData)) {
      const key = authKey ?? (await deriveAuthKey(userData.email, password));
      await prepareFirstRecovery(rawKey, aesKey, key).catch(() => {});
    }
  } finally {
    rawKey.fill(0);
  }
  return { success: true };
}

export type RecoveryStatus = { enabled: boolean; created_at?: string };

type PendingRecovery = RecoveryKit & { authKey: string };

// Makes the phrase the welcome dialog shows while the raw key is at hand (only at sign-in), sealed with the
// session key until the user confirms.
async function prepareFirstRecovery(
  rawKey: Uint8Array<ArrayBuffer>,
  aesKey: CryptoKey,
  authKey: string,
): Promise<void> {
  const status = await apiJSON<RecoveryStatus>("/api/auth/recovery", { method: "GET" });
  if (status.enabled) return;
  const pending: PendingRecovery = { ...(await createRecoveryKit(rawKey)), authKey };
  await putPendingRecovery(await encryptMessage(aesKey, JSON.stringify(pending)));
}

async function readPendingRecovery(): Promise<PendingRecovery | null> {
  const [sealed, key] = await Promise.all([getPendingRecovery(), ensureAesKey()]);
  if (!sealed || !key) return null;
  try {
    return JSON.parse(await decryptMessage(key, sealed)) as PendingRecovery;
  } catch {
    await deletePendingRecovery();
    return null;
  }
}

export async function loadFirstRecovery(): Promise<string[] | null> {
  return (await readPendingRecovery())?.words ?? null;
}

// It never replaces one saved meanwhile in another tab, since the words on screen would then be useless;
// `gone` means the step can't finish here.
export async function saveFirstRecovery(): Promise<{ error?: string; gone?: boolean }> {
  const pending = await readPendingRecovery();
  if (!pending) {
    return { error: "This phrase expired. You can make a new one in Settings.", gone: true };
  }
  try {
    await apiJSON<void>("/api/auth/recovery", {
      method: "POST",
      body: JSON.stringify({
        auth_key: pending.authKey,
        envelope: pending.envelope,
        recovery_key: pending.recoveryKey,
        replace: false,
      }),
    });
  } catch (error) {
    const gone = error instanceof HttpError && error.status === 409;
    if (gone) await deletePendingRecovery();
    return { error: error instanceof Error ? error.message : "Couldn't save the phrase", gone };
  }
  await deletePendingRecovery();
  return {};
}

export async function getRecoveryStatus(): Promise<RecoveryStatus> {
  return apiJSON<RecoveryStatus>("/api/auth/recovery", { method: "GET" });
}

export async function createRecoveryPhrase(password: string, replace: boolean): Promise<string[]> {
  const authKey = await currentAuthKey(password);
  const { encrypted_aes_key } = await apiJSON<{ encrypted_aes_key: string }>("/api/auth/key-envelope", {
    method: "POST",
    body: JSON.stringify({ auth_key: authKey }),
  });

  const rawKey = await unwrapRawAESKey(password, encrypted_aes_key);
  let kit: RecoveryKit;
  try {
    kit = await createRecoveryKit(rawKey);
  } finally {
    rawKey.fill(0);
  }

  await apiJSON<void>("/api/auth/recovery", {
    method: "POST",
    body: JSON.stringify({
      auth_key: authKey,
      envelope: kit.envelope,
      recovery_key: kit.recoveryKey,
      replace,
    }),
  });
  return kit.words;
}

// The AES key is re-wrapped, not regenerated, so chats and the recovery phrase survive a password change.
export async function changePassword(
  current: string,
  next: string,
  code?: string,
): Promise<{ error?: string; field?: "current" | "code" }> {
  const email = getUser()?.email;
  if (!email) return { error: "Not authenticated" };
  const [authKey, newAuthKey] = await Promise.all([
    deriveAuthKey(email, current),
    deriveAuthKey(email, next),
  ]);

  let envelope: string;
  try {
    const response = await apiJSON<{ encrypted_aes_key: string }>("/api/auth/key-envelope", {
      method: "POST",
      body: JSON.stringify({ auth_key: authKey }),
    });
    envelope = response.encrypted_aes_key;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      return { error: "That password isn't right.", field: "current" };
    }
    return { error: error instanceof Error ? error.message : "Couldn't change the password" };
  }

  const rawKey = await unwrapRawAESKey(current, envelope);
  let encryptedAESKey: string;
  try {
    encryptedAESKey = await wrapRawAESKey(rawKey, next);
  } finally {
    rawKey.fill(0);
  }

  try {
    await apiJSON<void>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({
        auth_key: authKey,
        new_auth_key: newAuthKey,
        encrypted_aes_key: encryptedAESKey,
        ...(code && secondFactor(code)),
      }),
    });
    return {};
  } catch (error) {
    const message = error instanceof Error ? error.message : "Couldn't change the password";
    const aboutCode = error instanceof HttpError && (error.status === 401 || error.status === 429) && !!code;
    return { error: message, field: aboutCode ? "code" : undefined };
  }
}

/** The answer is the same whether or not the address has an account. */
export async function forgotPassword(email: string): Promise<{ success: boolean; error?: string }> {
  try {
    await apiJSON<void>("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email, captcha_token: await takeCaptchaToken() }),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Couldn't send the link" };
  }
}

export type PasswordResetStart = { email: string; recovery_envelope?: string };

export async function startPasswordReset(token: string): Promise<PasswordResetStart> {
  return apiJSON<PasswordResetStart>("/api/auth/reset-password/start", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

// The recovery phrase re-wraps the same AES key under the new password, so chats survive.
export async function completePasswordReset(
  token: string,
  start: PasswordResetStart,
  phrase: string,
  password: string,
): Promise<void> {
  if (!start.recovery_envelope) throw new Error("This account has no recovery phrase.");
  const authKeyPromise = deriveAuthKey(start.email, password);
  const opened = await openWithPhrase(phrase, start.recovery_envelope);
  let encryptedAESKey: string;
  try {
    encryptedAESKey = await wrapRawAESKey(opened.rawKey, password);
  } finally {
    opened.rawKey.fill(0);
  }

  await apiJSON<void>("/api/auth/reset-password/complete", {
    method: "POST",
    body: JSON.stringify({
      token,
      mode: "phrase",
      auth_key: await authKeyPromise,
      encrypted_aes_key: encryptedAESKey,
      recovery_key: opened.recoveryKey,
    }),
  });
  if (isSignedIn()) await clearSession();
}

export type TwoFactorStatus = {
  available: boolean;
  enabled: boolean;
  enabled_at?: string;
  backup_codes_left: number;
};

export async function getTwoFactorStatus(): Promise<TwoFactorStatus> {
  return apiJSON<TwoFactorStatus>("/api/auth/2fa", { method: "GET" });
}

export async function setupTwoFactor(password: string): Promise<{ secret: string; uri: string }> {
  const authKey = await currentAuthKey(password);
  return apiJSON("/api/auth/2fa/setup", {
    method: "POST",
    body: JSON.stringify({ auth_key: authKey }),
  });
}

export async function enableTwoFactor(code: string): Promise<string[]> {
  const data = await apiJSON<{ backup_codes: string[] }>("/api/auth/2fa/enable", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  return data.backup_codes;
}

export async function sendTwoFactorEmailCode(): Promise<void> {
  await apiJSON<void>("/api/auth/2fa/email", { method: "POST" });
}

export async function disableTwoFactor(code: string, fromEmail: boolean): Promise<void> {
  await apiJSON<void>("/api/auth/2fa/disable", {
    method: "POST",
    body: JSON.stringify(fromEmail ? { code, method: "email" } : secondFactor(code)),
  });
}

export async function regenerateBackupCodes(code: string): Promise<string[]> {
  const data = await apiJSON<{ backup_codes: string[] }>("/api/auth/2fa/backup-codes", {
    method: "POST",
    body: JSON.stringify(secondFactor(code)),
  });
  return data.backup_codes;
}

export type DeleteAction = "chats" | "projects" | "memory" | "skills" | "library";
export type DeleteCheck = "none" | "password" | "two_factor";
export type DeleteChecks = Record<DeleteAction, DeleteCheck>;

export async function getDeleteChecks(): Promise<DeleteChecks> {
  return apiJSON<DeleteChecks>("/api/auth/delete-checks", { method: "GET" });
}

export async function setDeleteChecks(checks: DeleteChecks): Promise<void> {
  await apiJSON<void>("/api/auth/delete-checks", { method: "PUT", body: JSON.stringify(checks) });
}

/** A password goes as its auth key. The server then lets deletions through for 5 minutes. */
export async function confirmIdentity(
  check: "password" | "two_factor",
  secret: string,
): Promise<{ error?: string }> {
  const email = getUser()?.email;
  if (!email) return { error: "Not authenticated" };
  const body = check === "password"
    ? { check, auth_key: await deriveAuthKey(email, secret) }
    : { check, ...secondFactor(secret) };
  try {
    await apiJSON<void>("/api/auth/confirm", { method: "POST", body: JSON.stringify(body) });
    return {};
  } catch (error) {
    if (check === "password" && error instanceof HttpError && error.status === 401) {
      return { error: "That password isn't right." };
    }
    return { error: error instanceof Error ? error.message : "Couldn't confirm it's you" };
  }
}

function toUser(data: MeResponse): User {
  return {
    id: data.id,
    email: data.email,
    display_name: data.display_name,
    full_name: data.full_name,
    tier: data.tier,
    cancel_at_period_end: data.cancel_at_period_end,
    onboarding_completed: data.onboarding_completed,
  };
}

async function getMeData(): Promise<User> {
  const data = await apiJSON<MeResponse>("/api/auth/me", { method: "GET" });
  return toUser(data);
}

export async function getMe(): Promise<User | null> {
  try {
    return await getMeData();
  } catch {
    return null;
  }
}

// Three states: 'rejected' (the backend answered 401) is the only case that may sign the user out;
// 'unreachable' keeps cached data.
type SessionCheck =
  | { status: "ok"; user: User }
  | { status: "rejected" }
  | { status: "paused" }
  | { status: "unreachable" };

export type AuthControls = {
  registration_enabled: boolean;
  login_enabled: boolean;
  /** Absent from an older server, which doesn't say. */
  signed_in?: boolean;
};

export function getAuthControls(): Promise<AuthControls> {
  return apiJSON<AuthControls>("/api/auth/controls", { method: "GET" });
}

// getMe() maps every error to null, so this verifies a stored session without signing out during outages.
export async function checkSession(): Promise<SessionCheck> {
  if (!isSignedIn()) return { status: "rejected" };

  try {
    return { status: "ok", user: await getMeData() };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return { status: "rejected" };
    if (error instanceof HttpError && error.status === 503) return { status: "paused" };
    return { status: "unreachable" };
  }
}

export function logout(): void {
  clearSession().finally(() => {
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
  });
}

export async function updateProfile(displayName: string, fullName: string): Promise<User> {
  // Truncate by runes: the backend counts runes, while JS .length counts a surrogate pair twice.
  const clampName = (value: string) => [...value.trim()].slice(0, NAME_MAX_CHARS).join("");

  const data = await apiJSON<MeResponse>("/api/auth/me", {
    method: "PATCH",
    body: JSON.stringify({ display_name: clampName(displayName), full_name: clampName(fullName) }),
  });
  return toUser(data);
}

export async function deleteAllData(password: string): Promise<void> {
  await apiJSON<void>("/api/auth/delete-data", {
    method: "POST",
    body: JSON.stringify({ auth_key: await currentAuthKey(password), confirmation: "DELETE" }),
  });
  forgetChats();
  forgetPhotos();
}

// Only emails the confirmation link; the account is deleted when that link is opened.
export async function requestAccountDeletion(password: string): Promise<void> {
  await apiJSON<void>("/api/auth/request-account-deletion", {
    method: "POST",
    body: JSON.stringify({ auth_key: await currentAuthKey(password) }),
  });
}

export async function completeFirstRun(): Promise<User> {
  const data = await apiJSON<MeResponse>("/api/auth/complete-onboarding", { method: "POST" });
  return toUser(data);
}
