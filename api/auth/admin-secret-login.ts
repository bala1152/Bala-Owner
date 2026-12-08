import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  extractClientIp,
  loginWithAdminSecretCode,
} from '../../src/lib/admin-secret-auth.ts';
import { HttpError } from '../../src/lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from '../../src/lib/supabase-server.ts';
import { readJsonBody, sendJson } from '../_cloudinary.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (!getSupabaseServerStatus().configured) {
    sendJson(res, 503, { error: 'Authentication service is not configured.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const secretNumber = typeof body.secretNumber === 'string' ? body.secretNumber : '';
    const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
    const session = await loginWithAdminSecretCode(secretNumber, clientIp);
    sendJson(res, 200, {
      ok: true,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      staffName: session.staffName,
    });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
      sendJson(res, 504, {
        error: 'Authentication service timed out. Please try again in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error(
      'POST /api/auth/admin-secret-login failed:',
      error instanceof Error ? error.message : 'unknown',
    );
    sendJson(res, 500, { error: 'Unable to complete Admin login. Please try again.' });
  }
}
