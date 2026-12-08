import type { User } from '@supabase/supabase-js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.ts';
import type { Customer, Invoice } from '../types/billing.ts';
import { fmtD, money } from '../utils/billing.ts';
import {
  type BillDatePreset,
  type BillStatusFilter,
  type PaymentMethodFilter,
  type TotalBillsResult,
  getBillStatus,
  getTotalItemCount,
  normalizePaymentMethod,
  queryTotalBills,
} from '../utils/totalBills.ts';
import { Icon } from './Icon.tsx';

interface TotalBillsPageProps {
  invoices: Invoice[];
  customers: Customer[];
  supabaseUser: User | null;
  syncVersion: number;
  hasPendingSync?: boolean;
  canCancel: boolean;
  canEdit?: boolean;
  onNewBill: () => void;
  onViewBill: (inv: Invoice) => void;
  onEditBill?: (inv: Invoice) => void;
  onPrintBill: (inv: Invoice) => void;
  onDownloadPdf: (inv: Invoice) => void;
  onReprintBill: (inv: Invoice) => void;
  onCancelBill: (invoiceId: string, reason?: string) => Promise<boolean>;
  onOpenSignIn: () => void;
  onToast: (msg: string) => void;
}

const DATE_PRESETS: Array<{ id: BillDatePreset; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'today', label: "Today's Bills" },
  { id: 'yesterday', label: "Yesterday's Bills" },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'custom', label: 'Custom Date Range' },
];

const PAYMENT_METHODS: Array<{ id: PaymentMethodFilter; label: string }> = [
  { id: 'all', label: 'All Payment Methods' },
  { id: 'Cash', label: 'Cash' },
  { id: 'UPI', label: 'UPI' },
  { id: 'Card', label: 'Card' },
  { id: 'Other', label: 'Other' },
];

const BILL_STATUSES: Array<{ id: BillStatusFilter; label: string }> = [
  { id: 'all', label: 'All Statuses' },
  { id: 'Completed', label: 'Completed' },
  { id: 'Cancelled', label: 'Cancelled' },
];

function methodBadgeClass(rawMethod: string | undefined): string {
  const m = normalizePaymentMethod(rawMethod);
  if (m === 'Cash') return 'g';
  if (m === 'UPI') return 'b';
  if (m === 'Card') return 'o';
  return 'n';
}

export const TotalBillsPage: React.FC<TotalBillsPageProps> = ({
  invoices,
  customers,
  supabaseUser,
  syncVersion,
  hasPendingSync = false,
  canCancel,
  canEdit = false,
  onNewBill,
  onViewBill,
  onEditBill,
  onPrintBill,
  onDownloadPdf,
  onReprintBill,
  onCancelBill,
  onOpenSignIn,
  onToast,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [datePreset, setDatePreset] = useState<BillDatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodFilter>('all');
  const [statusFilter, setStatusFilter] = useState<BillStatusFilter>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [remoteResult, setRemoteResult] = useState<TotalBillsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Instant search for local projection; debounce for Supabase API queries
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset to page 1 when search or filters change
  useEffect(() => {
    setPage(1);
  }, [searchInput, datePreset, dateFrom, dateTo, paymentMethod, statusFilter, pageSize]);

  const fetchFromSupabase = useCallback(async () => {
    if (!supabaseUser || !supabase) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg('');

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setRemoteResult(null);
        setLoading(false);
        return;
      }

      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      params.set('datePreset', datePreset);
      if (datePreset === 'custom') {
        if (dateFrom) params.set('dateFrom', dateFrom);
        if (dateTo) params.set('dateTo', dateTo);
      }
      params.set('paymentMethod', paymentMethod);
      params.set('status', statusFilter);
      params.set('page', String(page));
      params.set('pageSize', String(pageSize));

      const resp = await fetch(`/api/bills?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const payload = (await resp.json().catch(() => ({}))) as Partial<TotalBillsResult> & {
        error?: string;
      };

      if (!resp.ok || !Array.isArray(payload.bills) || !payload.summary) {
        throw new Error(payload.error || 'Unable to load bills from Supabase.');
      }

      setRemoteResult({
        bills: payload.bills,
        total: Number(payload.total) || 0,
        page: Number(payload.page) || 1,
        pageSize: Number(payload.pageSize) || pageSize,
        totalPages: Math.max(1, Number(payload.totalPages) || 1),
        summary: payload.summary,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load bills.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [
    supabaseUser,
    debouncedQuery,
    datePreset,
    dateFrom,
    dateTo,
    paymentMethod,
    statusFilter,
    page,
    pageSize,
  ]);

  useEffect(() => {
    if (!supabaseUser) {
      setRemoteResult(null);
      setErrorMsg('');
      setLoading(false);
      return;
    }
    if (hasPendingSync) {
      abortRef.current?.abort();
      setLoading(false);
      return;
    }
    void fetchFromSupabase();
    return () => {
      abortRef.current?.abort();
    };
  }, [supabaseUser, hasPendingSync, fetchFromSupabase, syncVersion, reloadTick]);

  // Live Supabase Realtime updates when signed in (debounced to avoid multi-row save bursts)
  const supabaseUserId = supabaseUser?.id ?? null;
  useEffect(() => {
    if (!supabaseUserId || !supabase) return;
    const client = supabase;
    let reloadTimer: number | null = null;
    const channel = client
      .channel(`total-bills-${supabaseUserId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'invoices',
          filter: `user_id=eq.${supabaseUserId}`,
        },
        () => {
          if (reloadTimer) window.clearTimeout(reloadTimer);
          reloadTimer = window.setTimeout(() => {
            setReloadTick((t) => t + 1);
          }, 400);
        },
      )
      .subscribe();

    return () => {
      if (reloadTimer) window.clearTimeout(reloadTimer);
      void client.removeChannel(channel);
    };
  }, [supabaseUserId]);

  const localResult = useMemo(
    () =>
      queryTotalBills(
        invoices,
        {
          q: searchInput,
          datePreset,
          dateFrom,
          dateTo,
          paymentMethod,
          status: statusFilter,
          page,
          pageSize,
        },
        customers,
      ),
    [invoices, customers, searchInput, datePreset, dateFrom, dateTo, paymentMethod, statusFilter, page, pageSize],
  );

  // Use Supabase server result when signed in and settled; show 0ms local projection while typing, syncing, or offline
  const isTypingQuery = searchInput !== debouncedQuery;
  const activeResult =
    supabaseUser && remoteResult && !errorMsg && !isTypingQuery && !hasPendingSync
      ? remoteResult
      : localResult;
  const { bills, total, totalPages, summary } = activeResult;
  const currentPage = Math.min(totalPages, Math.max(1, page));
  const startIndex = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endIndex = Math.min(total, currentPage * pageSize);

  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    datePreset !== 'all' ||
    paymentMethod !== 'all' ||
    statusFilter !== 'all';

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setPaymentMethod('all');
    setStatusFilter('all');
    setPage(1);
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      const ok = await onCancelBill(cancelTarget.id, cancelReason.trim() || undefined);
      if (ok) {
        setCancelTarget(null);
        setCancelReason('');
        if (supabaseUser) {
          setReloadTick((t) => t + 1);
        }
      }
    } finally {
      setCancelling(false);
    }
  };

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    const maxButtons = 5;
    let start = Math.max(1, currentPage - 2);
    const end = Math.min(totalPages, start + maxButtons - 1);
    if (end - start + 1 < maxButtons) {
      start = Math.max(1, end - maxButtons + 1);
    }
    for (let i = start; i <= end; i += 1) {
      pages.push(i);
    }
    return pages;
  }, [currentPage, totalPages]);

  return (
    <div data-testid="total-bills-page">
      <div className="sh">
        <div>
          <h2>Total Bills</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Search, filter, view, print, download PDF, reprint, or cancel bills
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {supabaseUser ? (
            <button
              type="button"
              className="btn s"
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={loading}
              title="Refresh from Supabase"
            >
              <Icon name="refresh" inline /> {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          ) : (
            <button type="button" className="btn s" onClick={onOpenSignIn}>
              <Icon name="user" inline /> Sign In to Sync
            </button>
          )}
          <button type="button" className="btn p" onClick={onNewBill}>
            <Icon name="plus" inline /> New Bill
          </button>
        </div>
      </div>

      {/* Dashboard Summary Cards */}
      <div className="k3 mb-4">
        <div className="card stat">
          <div className="si c1">
            <Icon name="bill" />
          </div>
          <div>
            <small>Total Completed Bills</small>
            <strong data-testid="summary-total-completed">{summary.totalCompleted}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c2">
            <Icon name="calendar" />
          </div>
          <div>
            <small>Today&apos;s Bills</small>
            <strong data-testid="summary-today-bills">{summary.todayBills}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c3">
            <Icon name="chart" />
          </div>
          <div>
            <small>This Month&apos;s Bills</small>
            <strong data-testid="summary-month-bills">{summary.thisMonthBills}</strong>
          </div>
        </div>

        <div className="card stat">
          <div className="si c4">
            <Icon name="rupee" />
          </div>
          <div>
            <small>Total Sales Amount</small>
            <strong data-testid="summary-total-sales">{money(summary.totalSalesAmount)}</strong>
          </div>
        </div>
      </div>

      {/* Search & Filters Card */}
      <div className="card mb-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <input
                type="text"
                aria-label="Search bills"
                data-testid="total-bills-search"
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 pr-9 text-sm text-slate-800 outline-none focus:border-blue-500"
                placeholder="Search by Bill No, Customer Name, Mobile, Product Name, or Date..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                  }}
                >
                  <Icon name="x" inline />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by payment method"
                data-testid="filter-payment-method"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-500"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodFilter)}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by bill status"
                data-testid="filter-bill-status"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-500"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as BillStatusFilter)}
              >
                {BILL_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>

              {hasActiveFilters && (
                <button type="button" className="btn s" onClick={resetFilters}>
                  <Icon name="x" inline /> Reset
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="tabs flex-wrap">
              {DATE_PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={datePreset === p.id ? 'on' : ''}
                  onClick={() => setDatePreset(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {datePreset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <label className="flex items-center gap-1.5">
                  <span>From</span>
                  <input
                    type="date"
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>To</span>
                  <input
                    type="date"
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Error State */}
      {errorMsg && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>
            <Icon name="warn" inline /> {errorMsg}
          </span>
          <button
            type="button"
            className="btn s"
            onClick={() => setReloadTick((t) => t + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Bills Table Card */}
      <div className="card">
        {loading && !remoteResult && bills.length === 0 ? (
          <div className="empty">Loading bills...</div>
        ) : bills.length === 0 ? (
          <div className="empty">
            {hasActiveFilters
              ? 'No bills match your current search or filter criteria.'
              : 'No bills found yet. Click "+ New Bill" to create your first invoice.'}
          </div>
        ) : (
          <div className="tw">
            <table data-testid="total-bills-table">
              <thead>
                <tr>
                  <th>Bill Number</th>
                  <th>Bill Date</th>
                  <th>Customer Name</th>
                  <th>Mobile Number</th>
                  <th>Total Items</th>
                  <th>Subtotal</th>
                  <th>Discount</th>
                  <th>Grand Total</th>
                  <th>Payment Method</th>
                  <th>Bill Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((inv) => {
                  const status = getBillStatus(inv);
                  const isCancelled = status === 'Cancelled';
                  const { lines, totalQty } = getTotalItemCount(inv);
                  const normMethod = normalizePaymentMethod(inv.method);
                  const itemSummaryTitle = (inv.items || [])
                    .map((it) => `${it.name} (x${it.qty})`)
                    .join(', ');

                  return (
                    <tr key={inv.id} className={isCancelled ? 'opacity-70' : undefined}>
                      <td>
                        <b className="whitespace-nowrap">{inv.id}</b>
                      </td>
                      <td className="whitespace-nowrap">{fmtD(inv.date)}</td>
                      <td>
                        <div className="font-medium text-slate-800">{inv.customer}</div>
                        {inv.items.length > 0 && (
                          <div
                            className="text-[11px] text-slate-500 max-w-[200px] truncate"
                            title={itemSummaryTitle}
                          >
                            {inv.items[0].name}
                            {inv.items.length > 1 ? ` +${inv.items.length - 1} more` : ''}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap">{inv.phone || '—'}</td>
                      <td className="whitespace-nowrap" title={itemSummaryTitle}>
                        {lines} {lines === 1 ? 'item' : 'items'}
                        {totalQty !== lines ? (
                          <span className="text-[11px] text-slate-500"> ({totalQty} qty)</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap">{money(inv.subtotal)}</td>
                      <td className="whitespace-nowrap">
                        {inv.discount > 0 ? `- ${money(inv.discount)}` : '₹0'}
                      </td>
                      <td className="whitespace-nowrap">
                        <b>{money(inv.total)}</b>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className={`bd ${methodBadgeClass(inv.method)}`} title={inv.method}>
                          {normMethod}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className={`bd ${isCancelled ? 'r' : 'g'}`}>{status}</span>
                      </td>
                      <td>
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            className="btn s"
                            title="View Bill"
                            onClick={() => onViewBill(inv)}
                          >
                            <Icon name="show" inline /> View
                          </button>
                          {canEdit && onEditBill && !isCancelled && (
                            <button
                              type="button"
                              className="btn s"
                              title="Edit Bill (Manager only)"
                              onClick={() => onEditBill(inv)}
                            >
                              <Icon name="edit" inline /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn s"
                            title="Print Bill"
                            onClick={() => onPrintBill(inv)}
                          >
                            <Icon name="print" inline /> Print
                          </button>
                          <button
                            type="button"
                            className="btn s"
                            title="Download PDF"
                            onClick={() => onDownloadPdf(inv)}
                          >
                            <Icon name="download" inline /> PDF
                          </button>
                          <button
                            type="button"
                            className="btn s"
                            title="Reprint Bill"
                            onClick={() => onReprintBill(inv)}
                          >
                            <Icon name="refresh" inline /> Reprint
                          </button>
                          {!isCancelled && (
                            <button
                              type="button"
                              className="btn s d"
                              title={
                                canCancel
                                  ? 'Cancel Bill (keeps record in database)'
                                  : 'Admin or Edit access required'
                              }
                              onClick={() => {
                                if (!canCancel) {
                                  onToast('Admin or Edit access required to cancel bills');
                                  return;
                                }
                                setCancelTarget(inv);
                                setCancelReason('');
                              }}
                            >
                              <Icon name="ban" inline /> Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        {total > 0 && (
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3 flex-wrap">
              <span>
                Showing <b>{startIndex}</b>–<b>{endIndex}</b> of <b>{total}</b>{' '}
                {total === 1 ? 'bill' : 'bills'}
                {loading && supabaseUser ? ' · Updating...' : ''}
              </span>
              <label className="flex items-center gap-1.5">
                <span>Rows:</span>
                <select
                  aria-label="Rows per page"
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                >
                  <option value={10}>10</option>
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                className="btn s"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </button>
              {pageNumbers.map((pn) => (
                <button
                  type="button"
                  key={pn}
                  className={`btn s ${pn === currentPage ? 'p' : ''}`}
                  onClick={() => setPage(pn)}
                >
                  {pn}
                </button>
              ))}
              <button
                type="button"
                className="btn s"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cancel Bill Confirmation Modal */}
      {cancelTarget && (
        <div
          className="mb"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-bill-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !cancelling) {
              setCancelTarget(null);
            }
          }}
        >
          <div className="md" style={{ maxWidth: 460 }}>
            <div className="mh">
              <span id="cancel-bill-title">Cancel Bill – {cancelTarget.id}</span>
              <button
                type="button"
                aria-label="Close cancel confirmation"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                <Icon name="x" inline />
              </button>
            </div>

            <p className="text-sm text-slate-600 mb-3">
              Are you sure you want to cancel bill <b>{cancelTarget.id}</b> for{' '}
              <b>{cancelTarget.customer}</b> ({money(cancelTarget.total)})? The bill will remain
              saved in your records with status <b>Cancelled</b> and will not be permanently
              deleted.
            </p>

            <div className="fg mb-3">
              <label htmlFor="cancel-reason-input">Cancellation Reason (optional)</label>
              <input
                id="cancel-reason-input"
                type="text"
                maxLength={200}
                placeholder="e.g. Duplicate entry, customer cancelled order"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                disabled={cancelling}
              />
            </div>

            <div className="acts">
              <button
                type="button"
                className="btn"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                Keep Bill
              </button>
              <button
                type="button"
                className="btn d"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
              >
                <Icon name="ban" inline /> {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
