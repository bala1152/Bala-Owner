import type { User } from '@supabase/supabase-js';
import React, { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts';
import type { UserProfile, UserRole } from '../types/auth.ts';
import type { AuthRecord, StaffMember } from '../types/billing.ts';
import { fmtD } from '../utils/billing.ts';
import { getOptimizedCloudinaryUrl } from '../utils/cloudinary.ts';
import { evaluateAccessGate, validateRegistrationInput } from '../utils/rbac.ts';
import {
  ASSET_IMAGES,
  getFails,
  hashPin,
  saveAuth,
  setFails,
  setSessionActive,
  setSessionUser,
} from '../utils/storage.ts';
import { Icon } from './Icon.tsx';

type AuthViewMode = 'signin' | 'admin_secret' | 'register' | 'forgot';

const REMEMBER_KEY = 'sakthi_remember_me';
const SESSION_ALIVE_KEY = 'sakthi_tab_session_alive';

export function getRememberPreference(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setRememberPreference(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
    sessionStorage.setItem(SESSION_ALIVE_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function shouldClearUnrememberedSession(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) === '0' && !sessionStorage.getItem(SESSION_ALIVE_KEY);
  } catch {
    return false;
  }
}

interface AuthOverlayProps {
  authReady: boolean;
  supabaseUser: User | null;
  userProfile: UserProfile | null;
  profileLoading: boolean;
  profileError: string;
  passwordRecoveryMode: boolean;
  workspaceLoading: boolean;
  workspaceError: string;
  authRecord: AuthRecord | null;
  defaultOwnerName: string;
  logoUrl?: string;
  staff: StaffMember[];
  onPasswordRecoveryDone: () => void;
  onRefreshProfile: () => void;
  onRetryWorkspace: () => void;
  onSupabaseSignOut: () => void;
  onLoginChannelChange?: (channel: 'manager' | 'admin_secret') => void;
  onClose?: () => void;
  onSuccess: (userKey: string, ownerName?: string) => void;
  onFailLog: (text: string) => void;
  onWipeReset: () => void;
}

export const AuthOverlay: React.FC<AuthOverlayProps> = ({
  authReady,
  supabaseUser,
  userProfile,
  profileLoading,
  profileError,
  passwordRecoveryMode,
  workspaceLoading,
  workspaceError,
  authRecord,
  defaultOwnerName,
  logoUrl,
  staff,
  onPasswordRecoveryDone,
  onRefreshProfile,
  onRetryWorkspace,
  onSupabaseSignOut,
  onLoginChannelChange,
  onClose,
  onSuccess,
  onFailLog,
  onWipeReset,
}) => {
  const shopLogo =
    getOptimizedCloudinaryUrl(logoUrl, { width: 420, crop: 'limit' }) || ASSET_IMAGES.logo;
  const isSetup = !authRecord;

  const [authMode, setAuthMode] = useState<AuthViewMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [requestedRole, setRequestedRole] = useState<UserRole>('Executive');
  const [rememberMe, setRememberMe] = useState<boolean>(() => getRememberPreference());
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [adminSecret, setAdminSecret] = useState('');
  const [showAdminSecret, setShowAdminSecret] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [infoMsg, setInfoMsg] = useState('');

  const [ownerName, setOwnerName] = useState(defaultOwnerName);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [userChoice, setUserChoice] = useState('admin');
  const [err, setErr] = useState('');
  const [failsCount, setFailsCount] = useState(0);
  const [lockUntil, setLockUntil] = useState(0);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetWord, setResetWord] = useState('');
  const [slowVerify, setSlowVerify] = useState(false);

  useEffect(() => {
    if (!supabaseUser || !profileLoading || userProfile) {
      setSlowVerify(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowVerify(true), 4_000);
    return () => window.clearTimeout(timer);
  }, [supabaseUser, profileLoading, userProfile]);

  const loginStaff = staff.filter((s) => s.login);

  const switchMode = (mode: AuthViewMode) => {
    setAuthMode(mode);
    setErr('');
    setInfoMsg('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowAdminSecret(false);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return setErr('Enter your email address.');
    if (!password) return setErr('Enter your password.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      setRememberPreference(rememberMe);
      const result = await Promise.race([
        supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        }),
        new Promise<never>((_, reject) =>
          window.setTimeout(
            () =>
              reject(
                new Error(
                  'Login request timed out. Supabase may be waking up — please try again in a moment.',
                ),
              ),
            15_000,
          ),
        ),
      ]);
      if (result.error) throw result.error;
      onLoginChannelChange?.('manager');
    } catch (error) {
      setErr(
        error instanceof Error ? error.message : 'Login failed. Please check your credentials.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminSecretLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const clean = adminSecret.replace(/\D/g, '');
    if (clean.length < 4 || clean.length > 12) {
      setErr('Enter the 4 to 12 digit Admin secret number.');
      return;
    }

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      setRememberPreference(rememberMe);
      const resp = await fetch('/api/auth/admin-secret-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretNumber: clean }),
        signal: controller.signal,
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        accessToken?: string;
        refreshToken?: string;
        error?: string;
      };
      if (!resp.ok || !payload.ok || !payload.accessToken || !payload.refreshToken) {
        throw new Error(payload.error || 'Invalid secret number. Please try again.');
      }

      onLoginChannelChange?.('admin_secret');
      const { error: sessErr } = await supabase.auth.setSession({
        access_token: payload.accessToken,
        refresh_token: payload.refreshToken,
      });
      if (sessErr) {
        onLoginChannelChange?.('manager');
        throw sessErr;
      }
      setAdminSecret('');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setErr('Login timed out. Please try again in a moment.');
      } else {
        setErr(error instanceof Error ? error.message : 'Admin login failed.');
      }
    } finally {
      window.clearTimeout(timer);
      setAuthBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;

    const validation = validateRegistrationInput({
      fullName,
      email,
      password,
      confirmPassword,
      requestedRole,
    });
    if (!validation.valid || !validation.normalized) {
      setErr(validation.error || 'Please check your registration details.');
      return;
    }

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const resp = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: validation.normalized.fullName,
          email: validation.normalized.email,
          password: validation.normalized.password,
          confirmPassword,
          requestedRole: validation.normalized.requestedRole,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Registration failed. Please try again.');
      }

      setInfoMsg(
        payload.message ||
          'Registration submitted! Your account is waiting for Manager approval.',
      );
      setAuthMode('signin');
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setShowConfirmPassword(false);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Registration failed. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return setErr('Enter your account email address.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
      setInfoMsg('Password reset link sent. Check your email inbox to reset your password.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not send reset email.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleUpdateRecoveredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    if (newPassword.length < 6) return setErr('New password must be at least 6 characters.');
    if (newPassword !== confirmNewPassword) return setErr('Passwords do not match.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setConfirmNewPassword('');
      onPasswordRecoveryDone();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not update password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const nm = ownerName.trim();
    if (!nm) return setErr('Enter your name');
    if (!/^\d{4,6}$/.test(pin)) return setErr('PIN must be 4 to 6 digits');
    if (pin !== confirmPin) return setErr('PINs do not match');

    const salt = Math.random().toString(36).slice(2);
    const hash = await hashPin(pin, salt);
    saveAuth({ name: nm, salt, hash });
    setSessionUser('admin');
    setSessionActive(true);
    onSuccess('admin', nm);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (Date.now() < lockUntil) {
      return setErr(`Too many attempts. Wait ${Math.ceil((lockUntil - Date.now()) / 1000)}s`);
    }
    if (!authRecord) return;

    let ok = false;
    if (userChoice === 'admin') {
      ok = (await hashPin(pin, authRecord.salt)) === authRecord.hash;
    } else {
      const idx = Number(userChoice);
      const s = staff[idx];
      ok = !!(s && s.login && (await hashPin(pin, s.login.salt)) === s.login.hash);
    }

    if (ok) {
      setFailsCount(0);
      if (userChoice !== 'admin') {
        const idx = Number(userChoice);
        const s = staff[idx];
        const f = getFails();
        if (s) delete f[s.id];
        setFails(f);
        setSessionUser(String(s.id));
        setSessionActive(true);
        onSuccess(String(s.id));
      } else {
        setSessionUser('admin');
        setSessionActive(true);
        onSuccess('admin');
      }
      return;
    }

    const nextFails = failsCount + 1;
    setFailsCount(nextFails);
    if (userChoice !== 'admin') {
      const idx = Number(userChoice);
      const s = staff[idx];
      if (s) {
        const f = getFails();
        f[s.id] = (f[s.id] || 0) + 1;
        setFails(f);
        if (f[s.id] >= 3) {
          onFailLog(`${s.name} entered wrong password ${f[s.id]} times`);
        }
      }
    }
    if (nextFails >= 5) {
      setLockUntil(Date.now() + 30000);
      setErr('Too many wrong PINs. Wait 30s');
    } else {
      setErr(`Wrong PIN (${5 - nextFails} tries left)`);
    }
  };

  if (!isSupabaseConfigured) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Connect Supabase</h2>
          <p>
            Add <b>VITE_SUPABASE_URL</b>, <b>VITE_SUPABASE_ANON_KEY</b>, <b>SUPABASE_URL</b>,{' '}
            <b>SUPABASE_ANON_KEY</b>, <b>SUPABASE_SERVICE_ROLE_KEY</b>, and{' '}
            <b>INITIAL_MANAGER_PASSWORD</b> in your environment settings to enable login and
            role-based approval.
          </p>
          {onClose && (
            <button type="button" className="btn p" onClick={onClose}>
              Back to App
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Sakthi Digital Flex</h2>
          <p>Checking your session...</p>
        </div>
      </div>
    );
  }

  if (passwordRecoveryMode) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <form onSubmit={(e) => void handleUpdateRecoveredPassword(e)}>
            <h2>Set New Password</h2>
            <p>Choose a new password for your Sakthi Digital Flex account</p>
            <div className="f">
              <label htmlFor="supa_np">New Password</label>
              <input
                id="supa_np"
                type="password"
                className="nm"
                autoComplete="new-password"
                placeholder="At least 6 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="supa_cnp">Confirm New Password</label>
              <input
                id="supa_cnp"
                type="password"
                className="nm"
                autoComplete="new-password"
                placeholder="Re-enter password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
            </div>
            <div className="aerr">{err}</div>
            <button type="submit" className="btn p" disabled={authBusy}>
              {authBusy ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Login / Register / Forgot Password page
  if (!supabaseUser) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac" style={{ maxWidth: 440 }}>
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Sakthi Digital Flex</h2>
          <p>
            {authMode === 'admin_secret'
              ? 'Enter the secret number created by the Manager to access Admin.'
              : authMode === 'register'
                ? 'Register your employee account for Manager approval.'
                : authMode === 'forgot'
                  ? 'Enter your email address to receive a password reset link.'
                  : 'Sign in with your approved Manager or Executive account.'}
          </p>

          {authMode !== 'forgot' && (
            <div className="tabs mb-4 justify-center" role="tablist" aria-label="Login type">
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'signin' || authMode === 'register'}
                data-testid="tab-manager-login"
                className={authMode === 'signin' || authMode === 'register' ? 'on' : ''}
                onClick={() => switchMode('signin')}
              >
                Manager Login
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'admin_secret'}
                data-testid="tab-admin-login"
                className={authMode === 'admin_secret' ? 'on' : ''}
                onClick={() => switchMode('admin_secret')}
              >
                Admin Login
              </button>
            </div>
          )}

          {infoMsg && (
            <div
              data-testid="auth-info-msg"
              className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-left text-xs text-emerald-800"
            >
              {infoMsg}
            </div>
          )}

          {authMode === 'signin' && (
            <form onSubmit={(e) => void handleSignIn(e)} data-testid="login-form">
              <div className="f">
                <label htmlFor="supa_email">Email Address</label>
                <input
                  id="supa_email"
                  type="email"
                  className="nm"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="f">
                <label htmlFor="supa_pw">Password</label>
                <div className="relative">
                  <input
                    id="supa_pw"
                    type={showPassword ? 'text' : 'password'}
                    className="nm pr-10"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <Icon name={showPassword ? 'hidden' : 'show'} inline />
                  </button>
                </div>
              </div>

              <div className="mb-3 flex items-center justify-between text-xs text-slate-600">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  <span>Remember Me</span>
                </label>
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => switchMode('forgot')}
                >
                  Forgot Password?
                </button>
              </div>

              <div className="aerr" role="alert">
                {err}
              </div>

              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Logging in...' : 'Manager Login'}
              </button>

              <div className="mt-3 text-xs text-slate-500">
                New employee?{' '}
                <button
                  type="button"
                  data-testid="tab-register"
                  className="linkbtn"
                  onClick={() => switchMode('register')}
                >
                  Register for approval
                </button>
              </div>
            </form>
          )}

          {authMode === 'admin_secret' && (
            <form
              onSubmit={(e) => void handleAdminSecretLogin(e)}
              data-testid="admin-secret-login-form"
            >
              <div className="f">
                <label htmlFor="admin_secret_code">Secret Number</label>
                <div className="relative">
                  <input
                    id="admin_secret_code"
                    type={showAdminSecret ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={12}
                    autoComplete="one-time-code"
                    className="nm pr-10 text-center tracking-widest text-base font-semibold"
                    placeholder="Enter secret number"
                    value={adminSecret}
                    onChange={(e) =>
                      setAdminSecret(e.target.value.replace(/\D/g, '').slice(0, 12))
                    }
                    required
                  />
                  <button
                    type="button"
                    aria-label={showAdminSecret ? 'Hide secret number' : 'Show secret number'}
                    onClick={() => setShowAdminSecret((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <Icon name={showAdminSecret ? 'hidden' : 'show'} inline />
                  </button>
                </div>
                <p className="mt-1.5 text-left text-[11px] text-slate-500">
                  Use the 4–12 digit secret number created by your Manager in Settings.
                </p>
              </div>

              <div className="aerr" role="alert">
                {err}
              </div>

              <button
                type="submit"
                className="btn p"
                disabled={authBusy || adminSecret.length < 4}
              >
                {authBusy ? 'Verifying...' : 'Admin Login'}
              </button>
            </form>
          )}

          {authMode === 'register' && (
            <form onSubmit={(e) => void handleRegister(e)} data-testid="register-form">
              <div className="f">
                <label htmlFor="supa_reg_name">Full Name</label>
                <input
                  id="supa_reg_name"
                  type="text"
                  className="nm"
                  autoComplete="name"
                  placeholder="e.g. Arun Kumar"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="f">
                <label htmlFor="supa_reg_email">Email Address</label>
                <input
                  id="supa_reg_email"
                  type="email"
                  className="nm"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="f">
                <label htmlFor="supa_reg_pw">Password (min 6 characters)</label>
                <div className="relative">
                  <input
                    id="supa_reg_pw"
                    type={showPassword ? 'text' : 'password'}
                    className="nm pr-10"
                    autoComplete="new-password"
                    placeholder="Create a strong password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <Icon name={showPassword ? 'hidden' : 'show'} inline />
                  </button>
                </div>
              </div>

              <div className="f">
                <label htmlFor="supa_reg_cpw">Confirm Password</label>
                <div className="relative">
                  <input
                    id="supa_reg_cpw"
                    type={showConfirmPassword ? 'text' : 'password'}
                    className="nm pr-10"
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <Icon name={showConfirmPassword ? 'hidden' : 'show'} inline />
                  </button>
                </div>
              </div>

              <div className="f">
                <label htmlFor="supa_reg_role">Role Selection</label>
                <div className="grid grid-cols-2 gap-2 text-left">
                  {(['Executive', 'Manager'] as const).map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => setRequestedRole(r)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                        requestedRole === r
                          ? 'border-blue-600 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold">{r}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {r === 'Executive' ? 'Billing & customers' : 'Requires approval'}
                      </div>
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-left text-[11px] text-slate-500">
                  {requestedRole === 'Manager'
                    ? 'Manager privileges cannot be self-granted. An existing authorized Manager must approve your request.'
                    : 'Executive accounts start as Pending until approved by the Manager.'}
                </p>
              </div>

              <div className="aerr" role="alert">
                {err}
              </div>

              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Registering...' : 'Register'}
              </button>
            </form>
          )}

          {authMode === 'forgot' && (
            <form onSubmit={(e) => void handleForgotPassword(e)}>
              <div className="f">
                <label htmlFor="supa_fp_email">Account Email</label>
                <input
                  id="supa_fp_email"
                  type="email"
                  className="nm"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="aerr" role="alert">
                {err}
              </div>
              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Sending link...' : 'Send Reset Link'}
              </button>
              <div className="mt-3">
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => switchMode('signin')}
                >
                  Back to Login
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Checking profile & approval status
  if (profileLoading && !userProfile) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Verifying Account</h2>
          <p>Checking role &amp; approval status for {supabaseUser.email || 'your account'}...</p>
          {slowVerify && (
            <div className="mt-3">
              <p className="text-xs text-slate-500 mb-3">
                This is taking longer than usual. The server or database may be waking up.
              </p>
              <button type="button" className="btn p" onClick={onRefreshProfile}>
                Retry Verification
              </button>
              <div className="mt-3">
                <button type="button" className="linkbtn" onClick={onSupabaseSignOut}>
                  Sign out ({supabaseUser.email || 'Account'})
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if ((profileError || !userProfile) && supabaseUser) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Account Verification Failed</h2>
          <p>
            {profileError ||
              'Unable to load your account profile right now. Please click Retry or sign in again.'}
          </p>
          <button type="button" className="btn p" onClick={onRefreshProfile}>
            Retry
          </button>
          <div className="mt-3">
            <button type="button" className="linkbtn" onClick={onSupabaseSignOut}>
              Sign out ({supabaseUser.email || 'Account'})
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Strict Approval Gate — blocks Pending, Rejected, and Suspended accounts from dashboard
  if (userProfile) {
    const gate = evaluateAccessGate(userProfile);
    if (!gate.allowed) {
      const badgeClass =
        gate.status === 'Pending' ? 'o' : gate.status === 'Rejected' ? 'r' : 'r';
      return (
        <div id="auth" data-testid="approval-gate-screen">
          <div className="ac" style={{ maxWidth: 440 }}>
            <img src={shopLogo} alt="Sakthi Digital Flex" />
            <div className="mb-2">
              <span className={`bd ${badgeClass}`}>{gate.status}</span>
            </div>
            <h2>{gate.title}</h2>
            <p className="font-medium text-slate-800" data-testid="approval-gate-message">
              {gate.message}
            </p>

            {userProfile.rejectionReason && (
              <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs text-rose-800">
                <b>Note from Manager:</b> {userProfile.rejectionReason}
              </div>
            )}

            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs text-slate-600 space-y-1">
              <div>
                <b>Name:</b> {userProfile.fullName}
              </div>
              <div>
                <b>Email:</b> {userProfile.email}
              </div>
              <div>
                <b>Requested Role:</b> {userProfile.requestedRole}
              </div>
              <div>
                <b>Registered:</b> {fmtD(userProfile.createdAt.slice(0, 10))}
              </div>
            </div>

            {gate.status === 'Pending' && (
              <button
                type="button"
                className="btn p mb-2"
                onClick={onRefreshProfile}
                disabled={profileLoading}
              >
                <Icon name="refresh" inline />{' '}
                {profileLoading ? 'Checking...' : 'Check Approval Status'}
              </button>
            )}

            <button
              type="button"
              className="btn w-full justify-center"
              onClick={onSupabaseSignOut}
            >
              <Icon name="logout" inline /> Sign Out
            </button>
          </div>
        </div>
      );
    }
  }

  if (workspaceLoading) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Loading Workspace</h2>
          <p>Fetching your shop data for {userProfile?.fullName || supabaseUser.email}...</p>
        </div>
      </div>
    );
  }

  if (workspaceError) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Could not load workspace</h2>
          <p>{workspaceError}</p>
          <button type="button" className="btn p" onClick={onRetryWorkspace}>
            Try Again
          </button>
          <div className="mt-3">
            <button type="button" className="linkbtn" onClick={onSupabaseSignOut}>
              Sign out ({supabaseUser.email || 'Account'})
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showResetConfirm) {
    return (
      <div id="auth">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Reset Terminal PIN &amp; Data</h2>
          <p>This resets your shop records and terminal PIN. Type DELETE to continue.</p>
          <div className="f">
            <label htmlFor="reset-word">Confirmation</label>
            <input
              id="reset-word"
              className="nm"
              value={resetWord}
              onChange={(e) => setResetWord(e.target.value)}
              placeholder="Type DELETE"
            />
          </div>
          <div className="aerr">{err}</div>
          <div className="acts">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setShowResetConfirm(false);
                setResetWord('');
                setErr('');
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn d"
              onClick={() => {
                if (resetWord !== 'DELETE') {
                  setErr('Please type DELETE in uppercase');
                  return;
                }
                onWipeReset();
              }}
            >
              Erase &amp; Reset PIN
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="auth" data-testid="auth-overlay">
      <div className="ac">
        <img src={shopLogo} alt="Sakthi Digital Flex" />
        {isSetup ? (
          <form onSubmit={handleSetup}>
            <h2>Welcome! Set up terminal PIN</h2>
            <p>Optional counter PIN · keeps staff &amp; owner views separate</p>
            <div className="f">
              <label htmlFor="a_n">Your Name</label>
              <input
                id="a_n"
                className="nm"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="a_p">Create PIN (4–6 digits)</label>
              <input
                id="a_p"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="a_c">Confirm PIN</label>
              <input
                id="a_c"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
              />
            </div>
            <div className="aerr">{err}</div>
            <button type="submit" className="btn p">
              Save &amp; Open App
            </button>
            <div className="mt-3">
              <button type="button" className="linkbtn" onClick={onSupabaseSignOut}>
                Sign out ({supabaseUser.email || 'Account'})
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleLogin}>
            <h2>{authRecord.name}</h2>
            <p>Enter PIN to open Sakthi Digital Flex</p>
            {loginStaff.length > 0 && (
              <div className="f">
                <label htmlFor="a_u">Login as</label>
                <select
                  id="a_u"
                  value={userChoice}
                  onChange={(e) => setUserChoice(e.target.value)}
                >
                  <option value="admin">{authRecord.name} (Admin)</option>
                  {staff.map((s, idx) =>
                    s.login ? (
                      <option key={s.id} value={String(idx)}>
                        {s.name} ({s.role})
                      </option>
                    ) : null,
                  )}
                </select>
              </div>
            )}
            <div className="f">
              <label htmlFor="a_p">PIN</label>
              <input
                id="a_p"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
            <div className="aerr">{err}</div>
            <button type="submit" className="btn p">
              Unlock
            </button>
            <div className="mt-3 flex items-center justify-center gap-4">
              <button
                type="button"
                className="linkbtn"
                onClick={() => {
                  setErr('');
                  setShowResetConfirm(true);
                }}
              >
                Forgot PIN?
              </button>
              <button type="button" className="linkbtn" onClick={onSupabaseSignOut}>
                Sign out
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
