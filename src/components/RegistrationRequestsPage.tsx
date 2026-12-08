import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase.ts';
import type {
  ApprovalStatus,
  RegistrationReviewAction,
  UserProfile,
  UserRole,
} from '../types/auth.ts';
import { fmtD } from '../utils/billing.ts';
import { Icon } from './Icon.tsx';

interface RegistrationRequestsPageProps {
  currentUserId: string;
  realtimeTick: number;
  onCountsChange?: (pendingCount: number) => void;
  onToast: (msg: string) => void;
}

type StatusTab = 'all' | ApprovalStatus;

const STATUS_TABS: Array<{ id: StatusTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'Pending', label: 'Pending' },
  { id: 'Approved', label: 'Approved' },
  { id: 'Rejected', label: 'Rejected' },
  { id: 'Suspended', label: 'Suspended' },
];

function statusBadgeClass(status: ApprovalStatus): string {
  if (status === 'Approved') return 'g';
  if (status === 'Pending') return 'o';
  return 'r';
}

export const RegistrationRequestsPage: React.FC<RegistrationRequestsPageProps> = ({
  currentUserId,
  realtimeTick,
  onCountsChange,
  onToast,
}) => {
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    suspended: 0,
  });
  const [statusTab, setStatusTab] = useState<StatusTab>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [detailTarget, setDetailTarget] = useState<UserProfile | null>(null);
  const [editRole, setEditRole] = useState<UserRole>('Executive');
  const [editCustomers, setEditCustomers] = useState(true);
  const [editProducts, setEditProducts] = useState(false);
  const [editCancelBills, setEditCancelBills] = useState(false);

  const [reasonDlg, setReasonDlg] = useState<{
    profile: UserProfile;
    action: 'reject' | 'suspend';
  } | null>(null);
  const [reasonText, setReasonText] = useState('');

  const fetchRequests = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');

      const resp = await fetch('/api/admin/registrations?status=all', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        profiles?: UserProfile[];
        counts?: typeof counts;
        error?: string;
      };
      if (!resp.ok || !Array.isArray(payload.profiles)) {
        throw new Error(payload.error || 'Failed to load registration requests.');
      }

      setProfiles(payload.profiles);
      if (payload.counts) {
        setCounts(payload.counts);
        onCountsChange?.(payload.counts.pending);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load registration requests.');
    } finally {
      setLoading(false);
    }
  }, [onCountsChange]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests, realtimeTick]);

  const runAction = async (
    target: UserProfile,
    action: RegistrationReviewAction,
    opts?: {
      grantRole?: UserRole;
      reason?: string;
      permissions?: {
        canEditCustomers?: boolean;
        canEditProducts?: boolean;
        canCancelBills?: boolean;
      };
    },
  ): Promise<boolean> => {
    if (!supabase) return false;
    setBusyId(target.id);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');

      const resp = await fetch('/api/admin/registrations', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userId: target.id,
          action,
          grantRole: opts?.grantRole,
          reason: opts?.reason,
          permissions: opts?.permissions,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        profile?: UserProfile;
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        throw new Error(payload.error || 'Action failed.');
      }

      const labelMap: Record<RegistrationReviewAction, string> = {
        approve: `Approved ${target.fullName} (${opts?.grantRole || 'Executive'})`,
        reject: `Rejected ${target.fullName}'s registration`,
        suspend: `Suspended ${target.fullName}`,
        activate: `Reactivated ${target.fullName}`,
        update_permissions: `Updated permissions for ${target.fullName}`,
      };
      onToast(labelMap[action]);
      await fetchRequests();
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Operation failed.');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const openDetails = (p: UserProfile) => {
    setDetailTarget(p);
    setEditRole(p.approvalStatus === 'Pending' ? p.requestedRole : p.role);
    setEditCustomers(p.permissions.canEditCustomers);
    setEditProducts(p.permissions.canEditProducts);
    setEditCancelBills(p.permissions.canCancelBills);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (statusTab !== 'all' && p.approvalStatus !== statusTab) return false;
      if (!q) return true;
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.requestedRole.toLowerCase().includes(q) ||
        p.role.toLowerCase().includes(q)
      );
    });
  }, [profiles, statusTab, search]);

  return (
    <div data-testid="registration-requests-page">
      <div className="sh">
        <div>
          <h2>Registration Requests</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Approve, reject, suspend, or manage employee roles and permissions
          </p>
        </div>
        <button
          type="button"
          className="btn s"
          onClick={() => void fetchRequests()}
          disabled={loading}
        >
          <Icon name="refresh" inline /> {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* Summary Cards */}
      <div className="k3 mb-4">
        <div className="card stat">
          <div className="si c3">
            <Icon name="clock" />
          </div>
          <div>
            <small>Pending Requests</small>
            <strong data-testid="reg-count-pending">{counts.pending}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c2">
            <Icon name="check" />
          </div>
          <div>
            <small>Approved Accounts</small>
            <strong data-testid="reg-count-approved">{counts.approved}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c4">
            <Icon name="ban" />
          </div>
          <div>
            <small>Rejected / Suspended</small>
            <strong data-testid="reg-count-blocked">{counts.rejected + counts.suspended}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c1">
            <Icon name="staff" />
          </div>
          <div>
            <small>Total Accounts</small>
            <strong data-testid="reg-count-total">{counts.total}</strong>
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="card mb-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="tabs flex-wrap">
            {STATUS_TABS.map((t) => (
              <button
                type="button"
                key={t.id}
                className={statusTab === t.id ? 'on' : ''}
                onClick={() => setStatusTab(t.id)}
              >
                {t.label}
                {t.id === 'Pending' && counts.pending > 0 ? ` (${counts.pending})` : ''}
              </button>
            ))}
          </div>

          <input
            type="text"
            aria-label="Search employees"
            className="w-full md:w-72 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-blue-500"
            placeholder="Search name, email, or role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {errorMsg && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>
            <Icon name="warn" inline /> {errorMsg}
          </span>
          <button type="button" className="btn s" onClick={() => void fetchRequests()}>
            Retry
          </button>
        </div>
      )}

      {/* Requests Table */}
      <div className="card">
        {loading && profiles.length === 0 ? (
          <div className="empty">Loading registration requests...</div>
        ) : filtered.length === 0 ? (
          <div className="empty">No accounts found in this view.</div>
        ) : (
          <div className="tw">
            <table data-testid="registration-requests-table">
              <thead>
                <tr>
                  <th>Employee Name</th>
                  <th>Email Address</th>
                  <th>Requested Role</th>
                  <th>Registration Date</th>
                  <th>Approval Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const isSelf = p.id === currentUserId;
                  const isBusy = busyId === p.id;
                  return (
                    <tr key={p.id}>
                      <td>
                        <b>{p.fullName}</b>
                        {isSelf && (
                          <span className="ml-1.5 text-[11px] text-slate-500">(You)</span>
                        )}
                      </td>
                      <td>{p.email}</td>
                      <td>
                        <span className={`bd ${p.requestedRole === 'Manager' ? 'b' : 'n'}`}>
                          {p.requestedRole}
                        </span>
                        {p.approvalStatus === 'Approved' && p.role !== p.requestedRole && (
                          <span className="ml-1.5 text-[11px] text-slate-500">
                            (Active: {p.role})
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">{fmtD(p.createdAt.slice(0, 10))}</td>
                      <td>
                        <span className={`bd ${statusBadgeClass(p.approvalStatus)}`}>
                          {p.approvalStatus}
                        </span>
                      </td>
                      <td>
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          {!isSelf && p.approvalStatus === 'Pending' && (
                            <>
                              <button
                                type="button"
                                className="btn s p"
                                disabled={isBusy}
                                onClick={() => {
                                  if (p.requestedRole === 'Manager') {
                                    openDetails(p);
                                  } else {
                                    void runAction(p, 'approve', { grantRole: 'Executive' });
                                  }
                                }}
                              >
                                <Icon name="check" inline /> Approve
                              </button>
                              <button
                                type="button"
                                className="btn s d"
                                disabled={isBusy}
                                onClick={() => {
                                  setReasonDlg({ profile: p, action: 'reject' });
                                  setReasonText('');
                                }}
                              >
                                <Icon name="x" inline /> Reject
                              </button>
                            </>
                          )}

                          {!isSelf && p.approvalStatus === 'Approved' && (
                            <button
                              type="button"
                              className="btn s d"
                              disabled={isBusy}
                              onClick={() => {
                                setReasonDlg({ profile: p, action: 'suspend' });
                                setReasonText('');
                              }}
                            >
                              <Icon name="ban" inline /> Suspend
                            </button>
                          )}

                          {!isSelf &&
                            (p.approvalStatus === 'Suspended' || p.approvalStatus === 'Rejected') && (
                              <button
                                type="button"
                                className="btn s p"
                                disabled={isBusy}
                                onClick={() =>
                                  void runAction(
                                    p,
                                    p.approvalStatus === 'Suspended' ? 'activate' : 'approve',
                                    { grantRole: 'Executive' },
                                  )
                                }
                              >
                                <Icon name="check" inline /> Activate
                              </button>
                            )}

                          <button
                            type="button"
                            className="btn s"
                            onClick={() => openDetails(p)}
                          >
                            <Icon name="show" inline /> View Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* View Details & Permissions Modal */}
      {detailTarget && (
        <div
          className="mb"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setDetailTarget(null)}
        >
          <div className="md" style={{ maxWidth: 480 }}>
            <div className="mh">
              <span>Account Details – {detailTarget.fullName}</span>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => setDetailTarget(null)}
              >
                <Icon name="x" inline />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-y-2 text-sm mb-4 sm:grid-cols-2 sm:gap-x-4">
              <div>
                <b>Full Name:</b> {detailTarget.fullName}
              </div>
              <div>
                <b>Status:</b>{' '}
                <span className={`bd ${statusBadgeClass(detailTarget.approvalStatus)}`}>
                  {detailTarget.approvalStatus}
                </span>
              </div>
              <div className="sm:col-span-2">
                <b>Email:</b> {detailTarget.email}
              </div>
              <div>
                <b>Requested Role:</b> {detailTarget.requestedRole}
              </div>
              <div>
                <b>Active Role:</b> {detailTarget.role}
              </div>
              <div>
                <b>Registered:</b> {fmtD(detailTarget.createdAt.slice(0, 10))}
              </div>
              <div>
                <b>Approved On:</b>{' '}
                {detailTarget.approvedAt ? fmtD(detailTarget.approvedAt.slice(0, 10)) : '—'}
              </div>
              {detailTarget.rejectionReason && (
                <div className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  <b>Reason:</b> {detailTarget.rejectionReason}
                </div>
              )}
            </div>

            {detailTarget.id !== currentUserId && (
              <>
                {detailTarget.approvalStatus === 'Pending' && (
                  <div className="fg mb-3">
                    <label htmlFor="grant-role-select">Role to Grant on Approval</label>
                    <select
                      id="grant-role-select"
                      value={editRole}
                      onChange={(e) => setEditRole(e.target.value as UserRole)}
                    >
                      <option value="Executive">Executive (Standard Billing Access)</option>
                      <option value="Manager">Manager (Full Admin &amp; Approval Access)</option>
                    </select>
                  </div>
                )}

                {editRole === 'Executive' && (
                  <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                    <div className="font-semibold text-slate-700">Executive Permissions</div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCustomers}
                        onChange={(e) => setEditCustomers(e.target.checked)}
                      />
                      <span>Manage &amp; edit customers</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editProducts}
                        onChange={(e) => setEditProducts(e.target.checked)}
                      />
                      <span>Manage &amp; edit products/rates</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCancelBills}
                        onChange={(e) => setEditCancelBills(e.target.checked)}
                      />
                      <span>Cancel completed bills</span>
                    </label>
                  </div>
                )}
              </>
            )}

            <div className="acts">
              <button type="button" className="btn" onClick={() => setDetailTarget(null)}>
                Close
              </button>
              {detailTarget.id !== currentUserId && detailTarget.approvalStatus === 'Pending' && (
                <>
                  <button
                    type="button"
                    className="btn d"
                    disabled={busyId === detailTarget.id}
                    onClick={() => {
                      const target = detailTarget;
                      setDetailTarget(null);
                      setReasonDlg({ profile: target, action: 'reject' });
                      setReasonText('');
                    }}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="btn p"
                    disabled={busyId === detailTarget.id}
                    onClick={async () => {
                      const ok = await runAction(detailTarget, 'approve', {
                        grantRole: editRole,
                        permissions: {
                          canEditCustomers: editCustomers,
                          canEditProducts: editProducts,
                          canCancelBills: editCancelBills,
                        },
                      });
                      if (ok) setDetailTarget(null);
                    }}
                  >
                    Approve as {editRole}
                  </button>
                </>
              )}
              {detailTarget.id !== currentUserId &&
                detailTarget.approvalStatus === 'Approved' &&
                detailTarget.role === 'Executive' && (
                  <button
                    type="button"
                    className="btn p"
                    disabled={busyId === detailTarget.id}
                    onClick={async () => {
                      const ok = await runAction(detailTarget, 'update_permissions', {
                        permissions: {
                          canEditCustomers: editCustomers,
                          canEditProducts: editProducts,
                          canCancelBills: editCancelBills,
                        },
                      });
                      if (ok) setDetailTarget(null);
                    }}
                  >
                    Save Permissions
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Reject / Suspend Confirmation Modal */}
      {reasonDlg && (
        <div
          className="mb"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setReasonDlg(null)}
        >
          <div className="md" style={{ maxWidth: 440 }}>
            <div className="mh">
              <span>
                {reasonDlg.action === 'reject' ? 'Reject Registration' : 'Suspend Employee'} –{' '}
                {reasonDlg.profile.fullName}
              </span>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setReasonDlg(null)}
              >
                <Icon name="x" inline />
              </button>
            </div>
            <p className="text-sm text-slate-600 mb-3">
              {reasonDlg.action === 'reject'
                ? `Reject ${reasonDlg.profile.fullName}'s (${reasonDlg.profile.email}) registration request? They will be blocked from accessing the billing dashboard.`
                : `Suspend ${reasonDlg.profile.fullName}'s (${reasonDlg.profile.email}) account? They will lose dashboard access until reactivated.`}
            </p>
            <div className="fg mb-3">
              <label htmlFor="review-reason-input">Reason (optional)</label>
              <input
                id="review-reason-input"
                type="text"
                maxLength={240}
                placeholder="Enter a short note for this decision"
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
              />
            </div>
            <div className="acts">
              <button type="button" className="btn" onClick={() => setReasonDlg(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn d"
                disabled={busyId === reasonDlg.profile.id}
                onClick={async () => {
                  const ok = await runAction(reasonDlg.profile, reasonDlg.action, {
                    reason: reasonText.trim() || undefined,
                  });
                  if (ok) {
                    setReasonDlg(null);
                    setReasonText('');
                  }
                }}
              >
                {reasonDlg.action === 'reject' ? 'Confirm Reject' : 'Confirm Suspend'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
