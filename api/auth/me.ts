import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getOrSyncUserProfile,
  HttpError,
  listRegistrationProfiles,
  listUserNotifications,
} from '../../src/lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from '../../src/lib/supabase-server.ts';
import { verifyBearerHeader } from '../../src/middleware/auth.ts';
import { evaluateAccessGate, isApprovedManagerProfile } from '../../src/utils/rbac.ts';
import { sendJson } from '../_cloudinary.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (!getSupabaseServerStatus().configured) {
    sendJson(res, 503, { error: 'Authentication service is not configured.' });
    return;
  }

  const startedAt = Date.now();
  try {
    const user = await verifyBearerHeader(req.headers.authorization);
    if (!user) {
      sendJson(res, 401, { error: 'Unauthorized: Please sign in to continue.' });
      return;
    }

    const profile = await getOrSyncUserProfile(user, { bypassCache: true });
    const gate = evaluateAccessGate(profile);
    const isMgr = isApprovedManagerProfile(profile);

    const [notifRes, regRes] = await Promise.all([
      listUserNotifications(user).catch(() => ({ notifications: [], unreadCount: 0 })),
      isMgr
        ? listRegistrationProfiles(user, 'Pending').catch(() => null)
        : Promise.resolve(null),
    ]);

    console.info(
      `[api/auth/me] ok status=${profile.approvalStatus} role=${profile.role} ms=${Date.now() - startedAt}`,
    );

    sendJson(res, 200, {
      profile,
      accessAllowed: gate.allowed,
      gateMessage: gate.message,
      unreadNotifications: notifRes.unreadCount,
      pendingRequestsCount: regRes ? regRes.counts.pending : 0,
      notifications: notifRes.notifications,
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    if (error instanceof HttpError) {
      console.warn(`[api/auth/me] http=${error.status} code=${error.code || 'none'} ms=${elapsedMs}`);
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (error instanceof SupabaseUpstreamError) {
      console.error(`[api/auth/me] upstream=${error.status} code=${error.code} ms=${elapsedMs}`);
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (isTimeoutOrUpstreamError(error)) {
      console.error(`[api/auth/me] timeout ms=${elapsedMs}`);
      sendJson(res, 504, {
        error: 'Supabase database timed out while verifying your account. Please retry in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error(`[api/auth/me] error ms=${elapsedMs}:`, error instanceof Error ? error.message : 'unknown');
    sendJson(res, 500, { error: 'Unable to load account profile.' });
  }
}
