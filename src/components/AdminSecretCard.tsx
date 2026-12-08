import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.ts';
import { Icon } from './Icon.tsx';

interface AdminSecretStatus {
  configured: boolean;
  maskedHint?: string;
  length?: number;
  updatedAt?: string;
  updatedBy?: string;
  lastUsedAt?: string;
}

interface AdminSecretCardProps {
  canManage: boolean;
  onToast: (msg: string) => void;
}

function generateRandomDigits(length = 6): string {
  const bytes = new Uint32Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => String(n % 10)).join('');
}

function fmtTimestamp(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const AdminSecretCard: React.FC<AdminSecretCardProps> = ({ canManage, onToast }) => {
  const [status, setStatus] = useState<AdminSecretStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [secretInput, setSecretInput] = useState('');
  const [showInput, setShowInput] = useState(false);
  const [lastSavedCode, setLastSavedCode] = useState('');
  const [err, setErr] = useState('');

  const loadStatus = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        setLoading(false);
        return;
      }
      const resp = await fetch('/api/admin/secret-code', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = (await resp.json().catch(() => ({}))) as AdminSecretStatus & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(payload.error || 'Unable to load secret number status.');
      }
      setStatus({
        configured: Boolean(payload.configured),
        maskedHint: payload.maskedHint,
        length: payload.length,
        updatedAt: payload.updatedAt,
        updatedBy: payload.updatedBy,
        lastUsedAt: payload.lastUsedAt,
      });
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to load secret number status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || busy || !canManage) return;
    const clean = secretInput.replace(/\D/g, '');
    if (clean.length < 4 || clean.length > 12) {
      setErr('Secret number must be 4 to 12 digits (numbers only).');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');

      const resp = await fetch('/api/admin/secret-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ secretNumber: clean }),
      });
      const payload = (await resp.json().catch(() => ({}))) as AdminSecretStatus & {
        ok?: boolean;
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to save secret number.');
      }
      setStatus({
        configured: true,
        maskedHint: payload.maskedHint,
        length: payload.length,
        updatedAt: payload.updatedAt,
        updatedBy: payload.updatedBy,
      });
      setLastSavedCode(clean);
      setSecretInput('');
      setShowInput(false);
      onToast('Admin Login secret number saved');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save secret number.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!supabase || busy || !canManage) return;
    setBusy(true);
    setErr('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');
      const resp = await fetch('/api/admin/secret-code', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to disable secret number.');
      }
      setStatus({ configured: false });
      setLastSavedCode('');
      onToast('Admin Login secret number removed');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to disable secret number.');
    } finally {
      setBusy(false);
    }
  };

  if (!supabase) return null;

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div>
          <div className="ct" style={{ marginBottom: 2 }}>
            Admin Login Secret Number
          </div>
          <small className="mut">
            Create a 4–12 digit secret number so Admin can sign in from the &ldquo;Admin Login&rdquo; tab without email or password.
          </small>
        </div>
        {!loading && status && (
          <span className={`bd ${status.configured ? 'g' : 'n'}`}>
            {status.configured ? `Active (${status.maskedHint || '••••'})` : 'Not Set'}
          </span>
        )}
      </div>

      {loading ? (
        <p className="mut text-xs py-2">Loading secret number status...</p>
      ) : (
        <>
          {status?.configured && (
            <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                <b>Code:</b> {status.maskedHint} ({status.length} digits)
              </span>
              {status.updatedAt && (
                <span>
                  <b>Updated:</b> {fmtTimestamp(status.updatedAt)}
                </span>
              )}
              {status.lastUsedAt && (
                <span>
                  <b>Last Admin Login:</b> {fmtTimestamp(status.lastUsedAt)}
                </span>
              )}
            </div>
          )}

          {lastSavedCode && (
            <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                <b>New Secret Number (shown once):</b>{' '}
                <code className="font-mono text-sm font-bold tracking-widest">{lastSavedCode}</code>
              </span>
              <button
                type="button"
                className="btn s"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(lastSavedCode)
                    .then(() => onToast('Secret number copied'));
                }}
              >
                Copy
              </button>
            </div>
          )}

          {canManage ? (
            <form onSubmit={(e) => void handleSave(e)}>
              <div className="fg">
                <div className="f full">
                  <label htmlFor="admin_secret_input">
                    {status?.configured ? 'New Secret Number (4–12 digits)' : 'Create Secret Number (4–12 digits)'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <input
                        id="admin_secret_input"
                        type={showInput ? 'text' : 'password'}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={12}
                        autoComplete="off"
                        placeholder="Enter 4 to 12 digit secret number"
                        value={secretInput}
                        onChange={(e) => setSecretInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                        className="w-full pr-9"
                      />
                      <button
                        type="button"
                        aria-label={showInput ? 'Hide secret number' : 'Show secret number'}
                        onClick={() => setShowInput((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 border-0 bg-transparent p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        <Icon name={showInput ? 'hidden' : 'show'} inline />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setSecretInput(generateRandomDigits(6));
                        setShowInput(true);
                        setErr('');
                      }}
                    >
                      Generate 6-Digit
                    </button>
                  </div>
                </div>
              </div>

              {err && <div className="aerr text-left mt-1">{err}</div>}

              <div className="acts" style={{ marginTop: 10 }}>
                <button type="submit" className="btn p" disabled={busy || secretInput.length < 4}>
                  {busy
                    ? 'Saving...'
                    : status?.configured
                      ? 'Update Secret Number'
                      : 'Create Secret Number'}
                </button>
                {status?.configured && (
                  <button
                    type="button"
                    className="btn d"
                    disabled={busy}
                    onClick={() => void handleRevoke()}
                  >
                    Disable Admin Login
                  </button>
                )}
              </div>
            </form>
          ) : (
            <p className="mut text-xs">
              Signed in via Admin Secret Number. Only <b>Manager Login</b> (email &amp; password) can create, change, or disable this secret number.
            </p>
          )}
        </>
      )}
    </div>
  );
};
