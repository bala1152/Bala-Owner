import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AppState,
  DiscountAdjustment,
  InvoiceItem,
  JobStage,
  NotificationItem,
  PrintSize,
  QuoteStatus,
  StaffLogin,
  TrashRemovalItem,
} from '../types/billing.ts';
import { createSeedState } from '../utils/storage.ts';
import { DEFAULT_UPI_CONFIG } from '../utils/upi.ts';
import { createUserScopedSupabaseClient } from './supabase-server.ts';
import type { AuthenticatedUser } from '../middleware/auth.ts';

function asPrintSize(val: unknown): PrintSize {
  return val === 'a5' || val === 't80' ? val : 'a4';
}

export function validateWorkspacePayload(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<AppState>;
  if (!candidate.settings || typeof candidate.settings !== 'object') return null;
  if (!Array.isArray(candidate.invoices) || !Array.isArray(candidate.products)) return null;
  return candidate as AppState;
}

function mapSupabaseErrorMessage(error: unknown, fallback: string): string {
  const msg =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : '';
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  if (code === '42P01' || msg.includes('Could not find the table') || msg.includes('schema cache')) {
    return 'Database tables are not initialized yet. Run supabase/migrations/001_initial_schema.sql in your Supabase SQL Editor.';
  }
  return fallback;
}

async function ensureUserProfile(client: SupabaseClient, user: AuthenticatedUser): Promise<void> {
  const { error } = await client.from('profiles').upsert(
    {
      id: user.id,
      email: user.email,
      display_name: user.name || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );
  if (error) {
    console.error('Supabase profile sync warning:', error.message);
  }
}

export async function saveUserWorkspace(accessToken: string, state: AppState): Promise<AppState> {
  const client = createUserScopedSupabaseClient(accessToken);
  const { error } = await client.rpc('save_user_workspace', {
    p_workspace: state,
  });

  if (error) {
    console.error('Supabase workspace save failed:', error);
    throw new Error(mapSupabaseErrorMessage(error, 'Failed to save workspace changes.'), {
      cause: error,
    });
  }

  return state;
}

export async function loadUserWorkspace(
  user: AuthenticatedUser,
  initialSeedOverride?: AppState | null,
): Promise<AppState> {
  const client = createUserScopedSupabaseClient(user.accessToken);
  await ensureUserProfile(client, user);

  const { data: settingsRow, error: settingsError } = await client
    .from('shop_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  if (settingsError) {
    console.error('Supabase settings load failed:', settingsError);
    throw new Error(mapSupabaseErrorMessage(settingsError, 'Failed to load workspace data.'), {
      cause: settingsError,
    });
  }

  if (!settingsRow) {
    const initialState = initialSeedOverride
      ? initialSeedOverride
      : (() => {
          const seed = createSeedState();
          const fallbackName = user.name || user.email.split('@')[0];
          if (fallbackName) {
            seed.settings.owner = fallbackName;
          }
          return seed;
        })();

    await saveUserWorkspace(user.accessToken, initialState);
    return initialState;
  }

  const [
    custRes,
    prodRes,
    invRes,
    payRes,
    jobRes,
    quoteRes,
    designRes,
    expRes,
    purchRes,
    stockRes,
    staffRes,
    notifRes,
    trashRes,
  ] = await Promise.all([
    client.from('customers').select('*').eq('user_id', user.id).order('sort_order').order('id'),
    client.from('products').select('*').eq('user_id', user.id).order('sort_order').order('id'),
    client.from('invoices').select('*').eq('user_id', user.id).order('no').order('id'),
    client.from('payments').select('*').eq('user_id', user.id).order('id'),
    client.from('job_orders').select('*').eq('user_id', user.id).order('id'),
    client.from('quotations').select('*').eq('user_id', user.id).order('id'),
    client.from('design_files').select('*').eq('user_id', user.id).order('id'),
    client.from('expenses').select('*').eq('user_id', user.id).order('id'),
    client.from('purchases').select('*').eq('user_id', user.id).order('id'),
    client.from('stock_items').select('*').eq('user_id', user.id).order('sort_order').order('id'),
    client.from('staff_members').select('*').eq('user_id', user.id).order('id'),
    client.from('notifications').select('*').eq('user_id', user.id).order('id'),
    client.from('trash_entries').select('*').eq('user_id', user.id).order('id'),
  ]);

  const firstErr = [
    custRes.error,
    prodRes.error,
    invRes.error,
    payRes.error,
    jobRes.error,
    quoteRes.error,
    designRes.error,
    expRes.error,
    purchRes.error,
    stockRes.error,
    staffRes.error,
    notifRes.error,
    trashRes.error,
  ].find(Boolean);

  if (firstErr) {
    console.error('Supabase workspace load failed:', firstErr);
    throw new Error(mapSupabaseErrorMessage(firstErr, 'Failed to load workspace data.'), {
      cause: firstErr,
    });
  }

  return {
    demo: Boolean(settingsRow.demo),
    settings: {
      shop: String(settingsRow.shop || 'Sakthi Digital Flex'),
      owner: String(settingsRow.owner || 'Admin'),
      phone: String(settingsRow.phone || ''),
      whatsapp: String(settingsRow.whatsapp || ''),
      alt: String(settingsRow.alt || ''),
      address: String(settingsRow.address || ''),
      pin: String(settingsRow.pin || ''),
      instagram: String(settingsRow.instagram || ''),
      prefix: String(settingsRow.prefix || 'S.No'),
      next: Number(settingsRow.next_invoice_no) || 1,
      terms: String(settingsRow.terms || ''),
      printSize: asPrintSize(settingsRow.print_size),
      upiId: String(settingsRow.upi_id || DEFAULT_UPI_CONFIG.pa),
      upiName: String(settingsRow.upi_name || DEFAULT_UPI_CONFIG.pn),
      logoUrl: settingsRow.logo_url || undefined,
      logoPublicId: settingsRow.logo_public_id || undefined,
    },
    customers: (custRes.data || []).map((c) => ({
      name: String(c.name || ''),
      phone: String(c.phone || ''),
      address: String(c.address || ''),
    })),
    products: (prodRes.data || []).map((p) => ({
      name: String(p.name || ''),
      rate: Number(p.rate) || 0,
      unit: String(p.unit || 'Sq.ft'),
    })),
    invoices: (invRes.data || []).map((i) => ({
      id: String(i.invoice_code),
      no: Number(i.no) || 0,
      date: String(i.date || ''),
      ts: String(i.ts || ''),
      delivery: i.delivery || undefined,
      customer: String(i.customer || ''),
      phone: String(i.phone || ''),
      address: i.address || undefined,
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
      cancelledAt: i.cancelled_at || undefined,
      cancelledBy: i.cancelled_by || undefined,
      cancelReason: i.cancel_reason || undefined,
      edited: i.edited || undefined,
      discAdj: Array.isArray(i.disc_adj) ? (i.disc_adj as DiscountAdjustment[]) : undefined,
    })),
    payments: (payRes.data || []).map((p) => ({
      id: String(p.payment_code),
      date: String(p.date || ''),
      ts: String(p.ts || ''),
      invoice: String(p.invoice || ''),
      customer: String(p.customer || ''),
      amount: Number(p.amount) || 0,
      method: String(p.method || 'Cash'),
      adv: p.adv ? true : undefined,
      by: p.by || undefined,
    })),
    jobs: (jobRes.data || []).map((j) => ({
      id: String(j.job_code),
      customer: String(j.customer || ''),
      title: String(j.title || ''),
      due: String(j.due || ''),
      priority: String(j.priority || 'Normal'),
      description: String(j.description || ''),
      status: String(j.status || 'Pending') as JobStage,
      created: String(j.created || ''),
      upd: String(j.upd || ''),
      invoice: j.invoice || undefined,
    })),
    quotes: (quoteRes.data || []).map((q) => ({
      id: String(q.quote_code),
      date: String(q.date || ''),
      customer: String(q.customer || ''),
      amount: Number(q.amount) || 0,
      description: String(q.description || ''),
      valid: String(q.valid || ''),
      status: String(q.status || 'Draft') as QuoteStatus,
    })),
    designs: (designRes.data || []).map((d) => ({
      id: Number(d.client_id),
      date: String(d.date || ''),
      name: String(d.name || ''),
      customer: String(d.customer || ''),
      job: String(d.job || ''),
      status: String(d.status || 'Draft') as QuoteStatus,
      notes: String(d.notes || ''),
      imageUrl: d.image_url || undefined,
      publicId: d.public_id || undefined,
      imageWidth: d.image_width ?? undefined,
      imageHeight: d.image_height ?? undefined,
      imageFormat: d.image_format || undefined,
      bytes: d.bytes ?? undefined,
    })),
    expenses: (expRes.data || []).map((e) => ({
      id: Number(e.client_id),
      date: String(e.date || ''),
      category: String(e.category || 'Other'),
      description: String(e.description || ''),
      paidto: String(e.paidto || ''),
      amount: Number(e.amount) || 0,
      method: String(e.method || 'Cash'),
    })),
    purchases: (purchRes.data || []).map((p) => ({
      id: Number(p.client_id),
      date: String(p.date || ''),
      supplier: String(p.supplier || ''),
      item: String(p.item || ''),
      qty: Number(p.qty) || 0,
      unit: String(p.unit || 'Pcs'),
      rate: Number(p.rate) || 0,
      paid: Number(p.paid) || 0,
    })),
    stock: (stockRes.data || []).map((k) => ({
      name: String(k.name || ''),
      unit: String(k.unit || 'Pcs'),
      qty: Number(k.qty) || 0,
      min: Number(k.min) || 0,
    })),
    staff: (staffRes.data || []).map((st) => ({
      id: Number(st.client_id),
      name: String(st.name || ''),
      role: String(st.role || ''),
      phone: String(st.phone || ''),
      salary: Number(st.salary) || 0,
      joined: String(st.joined || ''),
      login: (st.login as StaffLogin | null) || undefined,
      canEdit: Boolean(st.can_edit),
      req: Boolean(st.req),
    })),
    notifs: (notifRes.data || []).map((n) => ({
      id: Number(n.client_id),
      ts: String(n.ts || ''),
      by: String(n.by || 'System'),
      text: String(n.text || ''),
      to: String(n.to || 'all'),
      seen: (n.seen as Record<string, boolean>) || {},
      kind: (n.kind as NotificationItem['kind']) || undefined,
      salaryKey: n.salary_key || undefined,
    })),
    trash: (trashRes.data || []).map((tr) => ({
      id: Number(tr.client_id),
      ts: String(tr.ts || ''),
      by: String(tr.by || 'Admin'),
      label: String(tr.label || 'Item'),
      rem: (tr.rem as Record<string, TrashRemovalItem[]>) || {},
      mods: (tr.mods as Record<string, unknown[]> | null) || undefined,
      next: tr.next_no ?? undefined,
    })),
  };
}
