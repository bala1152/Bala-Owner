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
  formOpen?: boolean;
  onFormOpenChange?: (open: boolean) => void;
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
  formOpen,
  onFormOpenChange,
}) => {
  const [codes, setCodes] = useState<StaffCodeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);

  const [selectedStaffId, setSelectedStaffId] = useState<string>(
    staffList.length > 0 ? staffList[0].id : '__custom__',
  );
  const [customStaffName, setCustomStaffName] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [showInput, setShowInput] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ staffName: string; code: string } | null>(null);
  const [err, setErr] = useState('');

  const isFormOpen = formOpen !== undefined ? formOpen : internalOpen;
  const setFormOpen = (next: boolean) => {
    if (onFormOpenChange) onFormOpenChange(next);
    else setInternalOpen(next);
  };

  useEffect(() => {
    if (selectedStaffId !== '__custom__' && !staffList.some((s) => s.id === selectedStaffId)) {
      setSelectedStaffId(staffList.length > 0 ? staffList[0].id : '__custom__');
    }
  }, [staffList, selectedStaffId]);

  const loadCodes = useCallback(async () => {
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
  }, []);

  useEffect(() => {
    void loadCodes();
  }, [loadCodes]);

  const selectedStaff =
    selectedStaffId !== '__custom__'
      ? staffList.find((s) => s.id === selectedStaffId)
      : undefined;
  const resolvedStaffName = (selectedStaff ? selectedStaff.name : customStaffName).trim();
  const isUpdatingExisting = Boolean(
    resolvedStaffName &&
      codes.some((c) =>
        selectedStaff
          ? c.staffId === selectedStaff.id
          : c.staffName.toLowerCase() === resolvedStaffName.toLowerCase(),
      ),
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || busy || !canManage) return;
    if (!resolvedStaffName) {
      setErr('Please select a staff member or enter a staff name.');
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
          staffName: resolvedStaffName,
          ...(selectedStaff ? { staffId: selectedStaff.id } : {}),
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
      setLastSaved({ staffName: resolvedStaffName, code: clean });
      setSecretInput('');
      setCustomStaffName('');
      setShowInput(false);
      setFormOpen(false);
      onToast(
        isUpdatingExisting
          ? `Staff code updated for ${resolvedStaffName}`
          : `Staff code created for ${resolvedStaffName}`,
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
    <div id="staff-login-codes-card" className="card" style={{ marginTop: 14 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="ct" style={{ marginBottom: 2 }}>
            Staff Login Codes (Admin Login)
          </div>
          <small className="mut">
            Create a 4–12 digit staff code here. Only codes created in Staff Management can be used on the &ldquo;Admin Login&rdquo; tab.
          </small>
        </div>
        <div className="flex items-center gap-2">
          {!loading && (
            <span className={`bd ${codes.length > 0 ? 'g' : 'n'}`}>
              {codes.length > 0 ? `${codes.length} Active` : 'No Codes'}
            </span>
          )}
          {canManage && !isFormOpen && (
            <button
              type="button"
              className="btn s p"
              onClick={() => {
                setErr('');
                setFormOpen(true);
              }}
            >
              <Icon name="plus" inline /> Create Staff Code
            </button>
          )}
        </div>
      </div>

      {lastSaved && (
        <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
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
            <button
              type="button"
              className="btn s"
              onClick={() => setLastSaved(null)}
            >
              Hide
            </button>
          </div>
        </div>
      )}

      {canManage && isFormOpen && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          <div className="fg">
            <div className="f">
              <label htmlFor="staff_code_member">Staff Member</label>
              <select
                id="staff_code_member"
                value={selectedStaffId}
                onChange={(e) => {
                  setSelectedStaffId(e.target.value);
                  setErr('');
                }}
              >
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.role ? ` (${s.role})` : ''}
                  </option>
                ))}
                <option value="__custom__">+ Custom Staff Name</option>
              </select>
            </div>

            {selectedStaffId === '__custom__' && (
              <div className="f">
                <label htmlFor="staff_code_custom_name">Staff Name</label>
                <input
                  id="staff_code_custom_name"
                  type="text"
                  maxLength={60}
                  placeholder="e.g. Karthik / Counter 1"
                  value={customStaffName}
                  onChange={(e) => setCustomStaffName(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="f full">
              <label htmlFor="admin_secret_input">
                {isUpdatingExisting
                  ? `New Staff Code for ${resolvedStaffName} (4–12 digits)`
                  : 'Staff Code (4–12 digits)'}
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
                    placeholder="Enter 4 to 12 digit staff code"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    className="w-full pr-9"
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

          <div className="acts" style={{ marginTop: 10 }}>
            <button
              type="submit"
              className="btn p"
              disabled={busy || secretInput.length < 4 || !resolvedStaffName}
            >
              {busy
                ? 'Saving...'
                : isUpdatingExisting
                  ? 'Update Staff Code'
                  : 'Save Staff Code'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setFormOpen(false);
                setSecretInput('');
                setErr('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!isFormOpen && err && <div className="aerr text-left mb-2">{err}</div>}

      {loading ? (
        <p className="mut text-xs py-2">Loading staff codes...</p>
      ) : !codes.length ? (
        <div className="empty">
          No staff codes created yet. Click <b>Create Staff Code</b> to enable Admin Login.
        </div>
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

      {!canManage && (
        <p className="mut text-xs mt-2">
          Signed in via Staff Code. Only <b>Manager Login</b> (email &amp; password) can create or delete staff codes.
        </p>
      )}
    </div>
  );
};
