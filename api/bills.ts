import type { IncomingMessage, ServerResponse } from 'node:http';
import { getOrSyncUserProfile, HttpError } from '../src/lib/supabase-auth-admin.ts';
import { cancelUserBill, fetchUserTotalBills } from '../src/lib/supabase-bills.ts';
import { getSupabaseServerStatus } from '../src/lib/supabase-server.ts';
import { verifyBearerHeader } from '../src/middleware/auth.ts';
import { evaluateAccessGate } from '../src/utils/rbac.ts';
import { readJsonBody, sendJson } from './_cloudinary.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (!getSupabaseServerStatus().configured) {
    sendJson(res, 503, {
      error: 'Database service is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.',
    });
    return;
  }

  let authenticatedUser;
  try {
    authenticatedUser = await verifyBearerHeader(req.headers.authorization);
  } catch (error) {
    console.error('Bills auth verification failed:', error);
    sendJson(res, 401, { error: 'Unauthorized: Invalid session' });
    return;
  }

  if (!authenticatedUser) {
    sendJson(res, 401, { error: 'Unauthorized: Please sign in to continue' });
    return;
  }

  try {
    const profile = await getOrSyncUserProfile(authenticatedUser);
    const gate = evaluateAccessGate(profile);
    if (!gate.allowed) {
      sendJson(res, 403, {
        error: gate.message,
        approvalStatus: gate.status,
        code: `ACCOUNT_${gate.status.toUpperCase()}`,
      });
      return;
    }

    if (req.method === 'GET') {
      const parsedUrl = new URL(req.url || '/api/bills', 'http://localhost');
      const sp = parsedUrl.searchParams;
      const result = await fetchUserTotalBills(authenticatedUser, {
        q: sp.get('q') || '',
        datePreset: sp.get('datePreset') || 'all',
        dateFrom: sp.get('dateFrom') || undefined,
        dateTo: sp.get('dateTo') || undefined,
        paymentMethod: sp.get('paymentMethod') || 'all',
        status: sp.get('status') || 'all',
        page: Number(sp.get('page') || 1),
        pageSize: Number(sp.get('pageSize') || 15),
      });
      sendJson(res, 200, { ...result });
      return;
    }

    if (req.method === 'PATCH') {
      if (profile.role !== 'Manager' && !profile.permissions.canCancelBills) {
        sendJson(res, 403, {
          error: 'Forbidden: Only a Manager or authorized Executive can cancel bills.',
        });
        return;
      }
      const body = await readJsonBody(req);
      const invoiceCode = typeof body.invoiceCode === 'string' ? body.invoiceCode : '';
      const cancelledBy =
        typeof body.cancelledBy === 'string' && body.cancelledBy.trim()
          ? body.cancelledBy
          : profile.fullName;
      const reason = typeof body.reason === 'string' ? body.reason : undefined;
      if (!invoiceCode.trim()) {
        sendJson(res, 400, { error: 'Invoice number is required.' });
        return;
      }
      const updated = await cancelUserBill(authenticatedUser, invoiceCode, cancelledBy, reason);
      sendJson(res, 200, { ok: true, ...updated });
      return;
    }

    res.setHeader('Allow', 'GET, PATCH');
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('Bills API error:', error);
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Database request failed.',
    });
  }
}
