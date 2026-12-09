import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createOrUpdateStaffCode,
  getStaffCodesStatus,
  revokeStaffCode,
} from '../../src/lib/admin-secret-auth.ts';
import { getOrSyncUserProfile, HttpError } from '../../src/lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from '../../src/lib/supabase-server.ts';
import { isStaffCodeJwt, verifyBearerHeader } from '../../src/middleware/auth.ts';
import { evaluateAccessGate, isApprovedManagerProfile } from '../../src/utils/rbac.ts';
import { readJsonBody, sendJson } from '../_cloudinary.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (!getSupabaseServerStatus().configured) {
    sendJson(res, 503, { error: 'Authentication service is not configured.' });
    return;
  }

  try {
    const user = await verifyBearerHeader(req.headers.authorization);
    if (!user) {
      sendJson(res, 401, { error: 'Unauthorized: Please sign in to continue.' });
      return;
    }

    const profile = await getOrSyncUserProfile(user);
    const gate = evaluateAccessGate(profile);
    if (!gate.allowed || !isApprovedManagerProfile(profile) || isStaffCodeJwt(user.accessToken)) {
      sendJson(res, 403, { error: 'Forbidden: Only authorized Managers can manage staff codes.' });
      return;
    }

    if (req.method === 'GET') {
      const status = await getStaffCodesStatus(user.id);
      sendJson(res, 200, { ...status });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const secretNumber = typeof body.secretNumber === 'string' ? body.secretNumber : '';
      const staffName = typeof body.staffName === 'string' ? body.staffName : '';
      const staffId = typeof body.staffId === 'string' ? body.staffId : undefined;
      const result = await createOrUpdateStaffCode({
        secretNumber,
        staffName,
        staffId,
        createdBy: profile.fullName || user.email,
        managerUserId: user.id,
      });
      sendJson(res, 200, { ok: true, ...result.status, created: result.created });
      return;
    }

    if (req.method === 'DELETE') {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const queryId = urlObj.searchParams.get('id') || '';
      const body = queryId ? {} : await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
      const bodyId = typeof body.id === 'string' ? body.id : '';
      const status = await revokeStaffCode(queryId || bodyId || undefined, user.id);
      sendJson(res, 200, { ok: true, ...status });
      return;
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
      sendJson(res, 504, {
        error: 'Supabase timed out. Please retry in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error('api/admin/secret-code failed:', error instanceof Error ? error.message : 'unknown');
    sendJson(res, 500, { error: 'Unable to process staff code request.' });
  }
}
