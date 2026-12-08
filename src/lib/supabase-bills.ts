import type { AuthenticatedUser } from '../middleware/auth.ts';
import type { Customer, DiscountAdjustment, Invoice, InvoiceItem } from '../types/billing.ts';
import {
  type BillDatePreset,
  type BillStatusFilter,
  type PaymentMethodFilter,
  type TotalBillsResult,
  queryTotalBills,
} from '../utils/totalBills.ts';
import { createUserScopedSupabaseClient } from './supabase-server.ts';

export interface BillsApiParams {
  q?: string;
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  paymentMethod?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

const VALID_PRESETS = new Set<BillDatePreset>([
  'all',
  'today',
  'yesterday',
  'week',
  'month',
  'custom',
]);
const VALID_METHODS = new Set<PaymentMethodFilter>(['all', 'Cash', 'UPI', 'Card', 'Other']);
const VALID_STATUSES = new Set<BillStatusFilter>(['all', 'Completed', 'Cancelled']);

function mapInvoiceRow(i: Record<string, unknown>): Invoice {
  return {
    id: String(i.invoice_code || ''),
    no: Number(i.no) || 0,
    date: String(i.date || ''),
    ts: String(i.ts || ''),
    delivery: typeof i.delivery === 'string' && i.delivery ? i.delivery : undefined,
    customer: String(i.customer || ''),
    phone: String(i.phone || ''),
    address: typeof i.address === 'string' && i.address ? i.address : undefined,
    items: Array.isArray(i.items) ? (i.items as InvoiceItem[]) : [],
    subtotal: Number(i.subtotal) || 0,
    discount: Number(i.discount) || 0,
    charges: Number(i.charges) || 0,
    total: Number(i.total) || 0,
    advance: i.advance != null ? Number(i.advance) : undefined,
    paid: Number(i.paid) || 0,
    balance: Number(i.balance) || 0,
    method: String(i.method || 'Cash'),
    status: i.status === 'Cancelled' ? 'Cancelled' : 'Completed',
    cancelledAt: typeof i.cancelled_at === 'string' && i.cancelled_at ? i.cancelled_at : undefined,
    cancelledBy: typeof i.cancelled_by === 'string' && i.cancelled_by ? i.cancelled_by : undefined,
    cancelReason:
      typeof i.cancel_reason === 'string' && i.cancel_reason ? i.cancel_reason : undefined,
    edited: typeof i.edited === 'string' && i.edited ? i.edited : undefined,
    discAdj: Array.isArray(i.disc_adj) ? (i.disc_adj as DiscountAdjustment[]) : undefined,
  };
}

export async function fetchUserTotalBills(
  user: AuthenticatedUser,
  params: BillsApiParams,
): Promise<TotalBillsResult> {
  const client = createUserScopedSupabaseClient(user.accessToken);

  const [invRes, custRes] = await Promise.all([
    client
      .from('invoices')
      .select('*')
      .eq('user_id', user.id)
      .order('date', { ascending: false })
      .order('no', { ascending: false }),
    client.from('customers').select('name, phone, address').eq('user_id', user.id),
  ]);

  if (invRes.error) {
    console.error('Supabase fetch bills error:', invRes.error);
    throw new Error('Failed to load bills from Supabase.', { cause: invRes.error });
  }

  const invoices = (invRes.data || []).map((row) => mapInvoiceRow(row as Record<string, unknown>));
  const customers: Customer[] = (custRes.data || []).map((c) => ({
    name: String(c.name || ''),
    phone: String(c.phone || ''),
    address: String(c.address || ''),
  }));

  const datePreset = VALID_PRESETS.has(params.datePreset as BillDatePreset)
    ? (params.datePreset as BillDatePreset)
    : 'all';
  const paymentMethod = VALID_METHODS.has(params.paymentMethod as PaymentMethodFilter)
    ? (params.paymentMethod as PaymentMethodFilter)
    : 'all';
  const status = VALID_STATUSES.has(params.status as BillStatusFilter)
    ? (params.status as BillStatusFilter)
    : 'all';

  return queryTotalBills(
    invoices,
    {
      q: typeof params.q === 'string' ? params.q.slice(0, 120) : '',
      datePreset,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      paymentMethod,
      status,
      page: params.page,
      pageSize: params.pageSize,
    },
    customers,
  );
}

export async function cancelUserBill(
  user: AuthenticatedUser,
  invoiceCode: string,
  cancelledBy: string,
  reason?: string,
): Promise<{ invoiceCode: string; cancelledAt: string }> {
  const cleanCode = invoiceCode.trim();
  if (!cleanCode) {
    throw new Error('Invoice number is required.');
  }

  const client = createUserScopedSupabaseClient(user.accessToken);
  const cancelledAt = new Date().toISOString();
  const cleanReason = (reason || '').trim().slice(0, 240) || null;
  const cleanBy = (cancelledBy || user.name || user.email || 'Admin').trim().slice(0, 120);

  const { data, error } = await client
    .from('invoices')
    .update({
      status: 'Cancelled',
      cancelled_at: cancelledAt,
      cancelled_by: cleanBy,
      cancel_reason: cleanReason,
    })
    .eq('user_id', user.id)
    .eq('invoice_code', cleanCode)
    .select('invoice_code')
    .maybeSingle();

  if (error) {
    console.error('Supabase cancel bill error:', error);
    const msg = String(error.message || '');
    if (msg.includes('status') && (msg.includes('column') || msg.includes('schema cache'))) {
      throw new Error(
        'Bill status column is missing in Supabase. Run supabase/migrations/002_invoice_status.sql in your SQL Editor.',
        { cause: error },
      );
    }
    throw new Error('Failed to cancel bill in Supabase.', { cause: error });
  }

  if (!data) {
    throw new Error(`Bill ${cleanCode} was not found.`);
  }

  return { invoiceCode: cleanCode, cancelledAt };
}
