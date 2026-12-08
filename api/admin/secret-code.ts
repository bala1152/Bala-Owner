import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getAdminSecretStatus,
  revokeAdminSecretCode,
  setAdminSecretCode,
} from '../../src/lib/admin-secret-auth.ts';
import { getOrSyncUserProfile, HttpError } from '../../src/lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from '../../src/lib/supabase-server.ts';
import { verifyBearerHeader } from '../../src/middleware/auth.ts';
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
    if (!gate.allowed || !isApprovedManagerProfile(profile)) {
      sendJson(res, 403, { error: 'Forbidden: Only authorized Managers can manage the secret number.' });
      return;
    }

    if (req.method === 'GET') {
      const status = await getAdminSecretStatus();
      sendJson(res, 200, { ...status });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const secretNumber = typeof body.secretNumber === 'string' ? body.secretNumber : '';
      const status = await setAdminSecretCode(secretNumber, profile.fullName || user.email);
      sendJson(res, 200, { ok: true, ...status });
      return;
    }

    if (req.method === 'DELETE') {
      const status = await revokeAdminSecretCode();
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
      sendJson(res, 504, { error: 'Supabase timed out. Please retry in a moment.', code: 'SUPABASE_TIMEOUT' });
      return;
    }
    console.error('api/admin/secret-code failed:', error instanceof Error ? error.message : 'unknown');
    sendJson(res, 500, { error: 'Unable to process Admin secret number request.' });
  }
}
