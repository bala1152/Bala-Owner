import type { User } from '@supabase/supabase-js';
import React, { useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase.ts';
import type { AuthRecord, StaffMember } from '../types/billing.ts';
import { getOptimizedCloudinaryUrl } from '../utils/cloudinary.ts';
import {
  ASSET_IMAGES,
  getFails,
  hashPin,
  saveAuth,
  setFails,
  setSessionActive,
  setSessionUser,
} from '../utils/storage.ts';

type AuthViewMode = 'signin' | 'register' | 'forgot';

interface AuthOverlayProps {
  authReady: boolean;
  supabaseUser: User | null;
  passwordRecoveryMode: boolean;
  workspaceLoading: boolean;
  workspaceError: string;
  authRecord: AuthRecord | null;
  defaultOwnerName: string;
  logoUrl?: string;
  staff: StaffMember[];
  onPasswordRecoveryDone: () => void;
  onRetryWorkspace: () => void;
  onSupabaseSignOut: () => void;
  onClose?: () => void;
  onSuccess: (userKey: string, ownerName?: string) => void;
  onFailLog: (text: string) => void;
  onWipeReset: () => void;
}

export const AuthOverlay: React.FC<AuthOverlayProps> = ({
  authReady,
  supabaseUser,
  passwordRecoveryMode,
  workspaceLoading,
  workspaceError,
  authRecord,
  defaultOwnerName,
  logoUrl,
  staff,
  onPasswordRecoveryDone,
  onRetryWorkspace,
  onSupabaseSignOut,
  onClose,
  onSuccess,
  onFailLog,
  onWipeReset,
}) => {
  const shopLogo =
    getOptimizedCloudinaryUrl(logoUrl, { width: 420, crop: 'limit' }) || ASSET_IMAGES.logo;
  const isSetup = !authRecord;

  const [authMode, setAuthMode] = useState<AuthViewMode>('signin');
  const [fullName, setFullName] = useState(defaultOwnerName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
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

  const loginStaff = staff.filter((s) => s.login);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const cleanEmail = email.trim();
    if (!cleanEmail) return setErr('Enter your email address.');
    if (!password) return setErr('Enter your password.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) throw error;
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Sign in failed. Please check your credentials.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    if (!cleanName) return setErr('Enter your shop or owner name.');
    if (!cleanEmail) return setErr('Enter your email address.');
    if (password.length < 6) return setErr('Password must be at least 6 characters.');
    if (password !== confirmPassword) return setErr('Passwords do not match.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            full_name: cleanName,
          },
        },
      });
      if (error) throw error;
      if (!data.session) {
        setInfoMsg(
          'Account created! Please check your email inbox and click the confirmation link to sign in.',
        );
        setAuthMode('signin');
        setPassword('');
        setConfirmPassword('');
      }
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Registration failed. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || authBusy) return;
    const cleanEmail = email.trim();
    if (!cleanEmail) return setErr('Enter your account email address.');

    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
      setInfoMsg('Password reset email sent. Check your inbox for the recovery link.');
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

  const handleOAuthGoogle = async () => {
    if (!supabase || authBusy) return;
    setErr('');
    setInfoMsg('');
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) throw error;
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Google sign-in could not be started.');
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
            Add <b>VITE_SUPABASE_URL</b>, <b>VITE_SUPABASE_ANON_KEY</b>, <b>SUPABASE_URL</b>, and{' '}
            <b>SUPABASE_ANON_KEY</b> in your environment settings to enable sign-in and cloud sync.
          </p>
          {onClose && (
            <button type="button" className="btn p" onClick={onClose}>
              Back to Home Page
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
          <p>Checking your account session...</p>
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

  if (!supabaseUser) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Sakthi Digital Flex</h2>
          <p>Sign in or create an account to sync your bills, jobs, and shop records.</p>

          {authMode !== 'forgot' && (
            <div className="tabs mb-4 justify-center">
              <button
                type="button"
                className={authMode === 'signin' ? 'on' : ''}
                onClick={() => {
                  setAuthMode('signin');
                  setErr('');
                  setInfoMsg('');
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={authMode === 'register' ? 'on' : ''}
                onClick={() => {
                  setAuthMode('register');
                  setErr('');
                  setInfoMsg('');
                }}
              >
                Register
              </button>
            </div>
          )}

          {infoMsg && (
            <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-left text-xs text-emerald-800">
              {infoMsg}
            </div>
          )}

          {authMode === 'signin' && (
            <form onSubmit={(e) => void handleSignIn(e)}>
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
                />
              </div>
              <div className="f">
                <label htmlFor="supa_pw">Password</label>
                <input
                  id="supa_pw"
                  type="password"
                  className="nm"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="aerr">{err}</div>
              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Signing in...' : 'Sign In'}
              </button>
              <button
                type="button"
                className="btn mt-2 w-full justify-center"
                disabled={authBusy}
                onClick={() => void handleOAuthGoogle()}
              >
                Continue with Google
              </button>
              <div className="mt-3">
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => {
                    setAuthMode('forgot');
                    setErr('');
                    setInfoMsg('');
                  }}
                >
                  Forgot password?
                </button>
              </div>
            </form>
          )}

          {authMode === 'register' && (
            <form onSubmit={(e) => void handleRegister(e)}>
              <div className="f">
                <label htmlFor="supa_reg_name">Owner / Shop Name</label>
                <input
                  id="supa_reg_name"
                  className="nm"
                  autoComplete="name"
                  placeholder="e.g. SHARUKHAN.S"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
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
                />
              </div>
              <div className="f">
                <label htmlFor="supa_reg_pw">Password (min 6 chars)</label>
                <input
                  id="supa_reg_pw"
                  type="password"
                  className="nm"
                  autoComplete="new-password"
                  placeholder="Create password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="f">
                <label htmlFor="supa_reg_cpw">Confirm Password</label>
                <input
                  id="supa_reg_cpw"
                  type="password"
                  className="nm"
                  autoComplete="new-password"
                  placeholder="Confirm password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <div className="aerr">{err}</div>
              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Creating account...' : 'Create Account'}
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
                />
              </div>
              <div className="aerr">{err}</div>
              <button type="submit" className="btn p" disabled={authBusy}>
                {authBusy ? 'Sending link...' : 'Send Reset Link'}
              </button>
              <div className="mt-3">
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => {
                    setAuthMode('signin');
                    setErr('');
                    setInfoMsg('');
                  }}
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
          {onClose && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <button type="button" className="linkbtn" onClick={onClose}>
                Continue to Home Page
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (workspaceLoading) {
    return (
      <div id="auth" data-testid="auth-overlay">
        <div className="ac">
          <img src={shopLogo} alt="Sakthi Digital Flex" />
          <h2>Loading Workspace</h2>
          <p>Fetching your shop data for {supabaseUser.email || 'your account'}...</p>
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
          <div className="mt-3 flex items-center justify-center gap-4">
            {onClose && (
              <button type="button" className="linkbtn" onClick={onClose}>
                Continue to Home Page
              </button>
            )}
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
