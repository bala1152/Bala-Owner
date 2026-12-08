import type { BillStatus, Customer, Invoice } from '../types/billing.ts';
import { fmtD, pad, ymd } from './billing.ts';

export type BillDatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom';
export type PaymentMethodFilter = 'all' | 'Cash' | 'UPI' | 'Card' | 'Other';
export type BillStatusFilter = 'all' | BillStatus;

export interface TotalBillsQuery {
  q?: string;
  datePreset?: BillDatePreset;
  dateFrom?: string;
  dateTo?: string;
  paymentMethod?: PaymentMethodFilter;
  status?: BillStatusFilter;
  page?: number;
  pageSize?: number;
  now?: Date;
}

export interface TotalBillsSummary {
  totalCompleted: number;
  todayBills: number;
  thisMonthBills: number;
  totalSalesAmount: number;
}

export interface TotalBillsResult {
  bills: Invoice[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: TotalBillsSummary;
}

export function getBillStatus(inv: Pick<Invoice, 'status'>): BillStatus {
  return inv.status === 'Cancelled' ? 'Cancelled' : 'Completed';
}

export function normalizePaymentMethod(rawMethod: string | undefined): 'Cash' | 'UPI' | 'Card' | 'Other' {
  const m = String(rawMethod || '').trim().toLowerCase();
  if (!m) return 'Other';
  if (m.includes('cash')) return 'Cash';
  if (m.includes('upi') || m.includes('gpay') || m.includes('phonepe') || m.includes('paytm')) {
    return 'UPI';
  }
  if (m.includes('card') || m.includes('credit') || m.includes('debit')) return 'Card';
  return 'Other';
}

export function getTotalItemCount(inv: Pick<Invoice, 'items'>): { lines: number; totalQty: number } {
  const items = Array.isArray(inv.items) ? inv.items : [];
  const totalQty = items.reduce((acc, it) => acc + Math.max(0, Number(it.qty) || 0), 0);
  return { lines: items.length, totalQty };
}

export function resolveDatePresetRange(
  preset: BillDatePreset,
  customFrom?: string,
  customTo?: string,
  now = new Date(),
): { from: string | null; to: string | null } {
  const todayStr = ymd(now);

  if (preset === 'today') {
    return { from: todayStr, to: todayStr };
  }
  if (preset === 'yesterday') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const ys = ymd(y);
    return { from: ys, to: ys };
  }
  if (preset === 'week') {
    const offset = (now.getDay() + 6) % 7; // Monday start
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    return { from: ymd(start), to: todayStr };
  }
  if (preset === 'month') {
    const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1, 2)}-01`;
    return { from: monthStart, to: todayStr };
  }
  if (preset === 'custom') {
    const cleanFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(customFrom || '').trim())
      ? String(customFrom).trim()
      : null;
    const cleanTo = /^\d{4}-\d{2}-\d{2}$/.test(String(customTo || '').trim())
      ? String(customTo).trim()
      : null;
    if (cleanFrom && cleanTo && cleanFrom > cleanTo) {
      return { from: cleanTo, to: cleanFrom };
    }
    return { from: cleanFrom, to: cleanTo };
  }
  return { from: null, to: null };
}

export function computeTotalBillsSummary(invoices: Invoice[], now = new Date()): TotalBillsSummary {
  const todayStr = ymd(now);
  const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1, 2)}-01`;

  let totalCompleted = 0;
  let todayBills = 0;
  let thisMonthBills = 0;
  let totalSalesAmount = 0;

  for (const inv of invoices) {
    if (getBillStatus(inv) === 'Cancelled') continue;
    totalCompleted += 1;
    totalSalesAmount += Number(inv.total) || 0;
    if (inv.date === todayStr) {
      todayBills += 1;
    }
    if (inv.date >= monthStart && inv.date <= todayStr) {
      thisMonthBills += 1;
    }
  }

  return {
    totalCompleted,
    todayBills,
    thisMonthBills,
    totalSalesAmount,
  };
}

export function enrichInvoiceCustomer(
  invoices: Invoice[],
  customers: Customer[] = [],
): Invoice[] {
  if (!customers.length) return invoices;
  const byName = new Map<string, Customer>();
  for (const c of customers) {
    const key = c.name.trim().toLowerCase();
    if (key && !byName.has(key)) {
      byName.set(key, c);
    }
  }
  return invoices.map((inv) => {
    const matched = byName.get(inv.customer.trim().toLowerCase());
    if (!matched) return inv;
    if (inv.phone && inv.address) return inv;
    return {
      ...inv,
      phone: inv.phone || matched.phone || '',
      address: inv.address || matched.address || undefined,
    };
  });
}

export function matchesBillSearch(inv: Invoice, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const digitsQ = q.replace(/\D/g, '');
  if (inv.id.toLowerCase().includes(q)) return true;
  if (String(inv.no).includes(q)) return true;
  if (inv.customer.toLowerCase().includes(q)) return true;
  if ((inv.phone || '').toLowerCase().includes(q)) return true;
  if (digitsQ.length >= 3 && (inv.phone || '').replace(/\D/g, '').includes(digitsQ)) return true;
  if ((inv.date || '').toLowerCase().includes(q)) return true;
  if (fmtD(inv.date).toLowerCase().includes(q)) return true;
  if (Array.isArray(inv.items)) {
    for (const item of inv.items) {
      if ((item.name || '').toLowerCase().includes(q)) return true;
    }
  }
  return false;
}

export function queryTotalBills(
  rawInvoices: Invoice[],
  query: TotalBillsQuery = {},
  customers: Customer[] = [],
): TotalBillsResult {
  const now = query.now || new Date();
  const enriched = enrichInvoiceCustomer(rawInvoices, customers);
  const summary = computeTotalBillsSummary(enriched, now);

  const preset: BillDatePreset = query.datePreset || 'all';
  const { from, to } = resolveDatePresetRange(preset, query.dateFrom, query.dateTo, now);
  const methodFilter: PaymentMethodFilter = query.paymentMethod || 'all';
  const statusFilter: BillStatusFilter = query.status || 'all';
  const search = String(query.q || '').trim();

  const filtered = enriched
    .filter((inv) => {
      if (from && inv.date < from) return false;
      if (to && inv.date > to) return false;
      if (methodFilter !== 'all' && normalizePaymentMethod(inv.method) !== methodFilter) {
        return false;
      }
      if (statusFilter !== 'all' && getBillStatus(inv) !== statusFilter) {
        return false;
      }
      if (search && !matchesBillSearch(inv, search)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.no - a.no;
    });

  const pageSize = Math.min(100, Math.max(5, Number(query.pageSize) || 15));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Number(query.page) || 1));
  const start = (page - 1) * pageSize;

  return {
    bills: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    summary,
  };
}
