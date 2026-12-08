import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ensureInitialManagerProvisioned,
  getOrSyncUserProfile,
  HttpError,
  listRegistrationProfiles,
  listUserNotifications,
} from '../../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../../src/lib/supabase-server.ts';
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

  try {
    void ensureInitialManagerProvisioned();
    const user = await verifyBearerHeader(req.headers.authorization);
    if (!user) {
      sendJson(res, 401, { error: 'Unauthorized: Please sign in to continue.' });
      return;
    }

    const profile = await getOrSyncUserProfile(user, { bypassCache: true });
    const gate = evaluateAccessGate(profile);
    const isMgr = isApprovedManagerProfile(profile);

    const [notifRes, regRes] = await Promise.all([
      listUserNotifications(user),
      isMgr ? listRegistrationProfiles(user, 'Pending') : Promise.resolve(null),
    ]);

    sendJson(res, 200, {
      profile,
      accessAllowed: gate.allowed,
      gateMessage: gate.message,
      unreadNotifications: notifRes.unreadCount,
      pendingRequestsCount: regRes ? regRes.counts.pending : 0,
      notifications: notifRes.notifications,
    });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('GET /api/auth/me failed:', error);
    sendJson(res, 500, { error: 'Unable to load account profile.' });
  }
}
