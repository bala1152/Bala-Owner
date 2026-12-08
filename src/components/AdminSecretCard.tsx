import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.ts';
import { Icon } from './Icon.tsx';

export interface StaffCodeSummary {
  id: string;
  staffId?: string;
  staffName: string;
  maskedHint: string;
  length: number;
  createdAt: string;
  createdBy: string;
  lastUsedAt?: string;
}

interface StaffOption {
  id: string;
  name: string;
  role?: string;
}

interface AdminSecretCardProps {
  canManage: boolean;
  staffList: StaffOption[];
  onToast: (msg: string) => void;
}

function generateRandomDigits(length = 6): string {
  const bytes = new Uint32Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => String(n % 10)).join('');
}

function fmtTimestamp(iso?: string): string {
  if (!iso) return '—';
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

export const AdminSecretCard: React.FC<AdminSecretCardProps> = ({
  canManage,
  staffList,
  onToast,
}) => {
  const [codes, setCodes] = useState<StaffCodeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [staffNameInput, setStaffNameInput] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [showInput, setShowInput] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ staffName: string; code: string } | null>(null);
  const [err, setErr] = useState('');

  const loadCodes = useCallback(async () => {
    if (!supabase || !canManage) {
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
      const payload = (await resp.json().catch(() => ({}))) as {
        codes?: StaffCodeSummary[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(payload.error || 'Unable to load staff codes.');
      }
      setCodes(Array.isArray(payload.codes) ? payload.codes : []);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to load staff codes.');
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadCodes();
  }, [loadCodes]);

  const cleanStaffName = staffNameInput.trim();
  const isUpdatingExisting = Boolean(
    cleanStaffName && codes.some((c) => c.staffName.toLowerCase() === cleanStaffName.toLowerCase()),
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || busy || !canManage) return;
    if (!cleanStaffName) {
      setErr('Please enter a staff name.');
      return;
    }
    const clean = secretInput.replace(/\D/g, '');
    if (clean.length < 4 || clean.length > 12) {
      setErr('Staff code must be 4 to 12 digits (numbers only).');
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
        body: JSON.stringify({
          secretNumber: clean,
          staffName: cleanStaffName,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        codes?: StaffCodeSummary[];
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to save staff code.');
      }
      setCodes(Array.isArray(payload.codes) ? payload.codes : []);
      setLastSaved({ staffName: cleanStaffName, code: clean });
      setStaffNameInput('');
      setSecretInput('');
      setShowInput(false);
      onToast(
        isUpdatingExisting
          ? `Staff code updated for ${cleanStaffName}`
          : `Staff code created for ${cleanStaffName}`,
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save staff code.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (codeId: string, staffName: string) => {
    if (!supabase || busy || !canManage) return;
    setBusy(true);
    setErr('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');
      const resp = await fetch(`/api/admin/secret-code?id=${encodeURIComponent(codeId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        codes?: StaffCodeSummary[];
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to delete staff code.');
      }
      setCodes(Array.isArray(payload.codes) ? payload.codes : []);
      onToast(`Staff code removed for ${staffName}`);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to delete staff code.');
    } finally {
      setBusy(false);
    }
  };

  if (!supabase) return null;

  return (
    <>
      {lastSaved && (
        <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <b>{lastSaved.staffName}&rsquo;s Staff Code (shown once):</b>{' '}
            <code className="font-mono text-sm font-bold tracking-widest">{lastSaved.code}</code>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="btn s"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(lastSaved.code)
                  .then(() => onToast('Staff code copied'));
              }}
            >
              Copy
            </button>
            <button type="button" className="btn s" onClick={() => setLastSaved(null)}>
              Hide
            </button>
          </div>
        </div>
      )}

      {canManage ? (
        <div className="card">
          <div className="ct" style={{ marginBottom: 4 }}>
            Create Staff Code
          </div>
          <p className="mut mb-3 text-xs">
            Enter a staff name and create a 4–12 digit code. Staff use this code to sign in from the{' '}
            <b>Admin Login</b> tab.
          </p>
          <form onSubmit={(e) => void handleCreate(e)}>
            <div className="fg">
              <div className="f">
                <label htmlFor="staff_code_name">Staff Name</label>
                <input
                  id="staff_code_name"
                  type="text"
                  list={staffList.length > 0 ? 'staff_name_suggestions' : undefined}
                  maxLength={60}
                  autoComplete="off"
                  placeholder="e.g. Karthik / Arun / Counter 1"
                  value={staffNameInput}
                  onChange={(e) => {
                    setStaffNameInput(e.target.value);
                    setErr('');
                  }}
                  required
                />
                {staffList.length > 0 && (
                  <datalist id="staff_name_suggestions">
                    {staffList.map((s) => (
                      <option key={s.id} value={s.name} />
                    ))}
                  </datalist>
                )}
              </div>

              <div className="f">
                <label htmlFor="admin_secret_input">
                  {isUpdatingExisting
                    ? `New Code for ${cleanStaffName} (4–12 digits)`
                    : 'Staff Code (4–12 digits)'}
                </label>
                <div className="flex flex-wrap gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <input
                      id="admin_secret_input"
                      type={showInput ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={12}
                      autoComplete="off"
                      placeholder="Enter 4–12 digit code"
                      value={secretInput}
                      onChange={(e) => {
                        setSecretInput(e.target.value.replace(/\D/g, '').slice(0, 12));
                        setErr('');
                      }}
                      className="w-full pr-9"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showInput ? 'Hide staff code' : 'Show staff code'}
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

            <div className="acts" style={{ marginTop: 12 }}>
              <button
                type="submit"
                className="btn p"
                disabled={busy || secretInput.length < 4 || !cleanStaffName}
              >
                <Icon name="plus" inline />{' '}
                {busy
                  ? 'Saving...'
                  : isUpdatingExisting
                    ? 'Update Staff Code'
                    : 'Create Staff Code'}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="card">
          <p className="mut text-xs">
            Signed in via Staff Code. Only <b>Manager Login</b> (email &amp; password) can create,
            update, or delete staff codes.
          </p>
        </div>
      )}

      <div className="card" style={{ marginTop: 14 }}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <div className="ct" style={{ marginBottom: 2 }}>
              Active Staff Codes
            </div>
            <small className="mut">
              Only the codes listed below can sign in on the &ldquo;Admin Login&rdquo; tab.
            </small>
          </div>
          {!loading && (
            <span className={`bd ${codes.length > 0 ? 'g' : 'n'}`}>
              {codes.length > 0 ? `${codes.length} Active` : 'No Codes'}
            </span>
          )}
        </div>

        {!canManage && err && <div className="aerr text-left mb-2">{err}</div>}

        {loading ? (
          <p className="mut text-xs py-2">Loading staff codes...</p>
        ) : !codes.length ? (
          <div className="empty">No staff codes created yet. Create one above to enable Admin Login.</div>
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Staff Name</th>
                  <th>Code</th>
                  <th>Created / Updated</th>
                  <th>Last Admin Login</th>
                  <th>Status</th>
                  {canManage && <th />}
                </tr>
              </thead>
              <tbody>
                {codes.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <b>{c.staffName}</b>
                    </td>
                    <td>
                      <code className="font-mono text-xs">{c.maskedHint}</code>{' '}
                      <small className="mut">({c.length} digits)</small>
                    </td>
                    <td>
                      <small className="mut">{fmtTimestamp(c.createdAt)}</small>
                    </td>
                    <td>
                      <small className="mut">{fmtTimestamp(c.lastUsedAt)}</small>
                    </td>
                    <td>
                      <span className="bd g">
                        <Icon name="check" inline /> Active
                      </span>
                    </td>
                    {canManage && (
                      <td>
                        <button
                          type="button"
                          className="btn s d"
                          disabled={busy}
                          aria-label={`Delete staff code for ${c.staffName}`}
                          onClick={() => void handleDelete(c.id, c.staffName)}
                        >
                          <Icon name="trash" inline className="o" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};
