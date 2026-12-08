import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getOrSyncUserProfile,
  HttpError,
  listRegistrationProfiles,
  reviewRegistrationProfile,
} from '../../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../../src/lib/supabase-server.ts';
import { isStaffCodeJwt, verifyBearerHeader } from '../../src/middleware/auth.ts';
import type { RegistrationReviewAction, UserRole } from '../../src/types/auth.ts';
import { isApprovedManagerProfile } from '../../src/utils/rbac.ts';
import { readJsonBody, sendJson } from '../_cloudinary.ts';

const VALID_ACTIONS = new Set<RegistrationReviewAction>([
  'approve',
  'reject',
  'suspend',
  'activate',
  'update_permissions',
]);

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

    const managerProfile = await getOrSyncUserProfile(user);
    if (!isApprovedManagerProfile(managerProfile) || isStaffCodeJwt(user.accessToken)) {
      sendJson(res, 403, {
        error: 'Forbidden: Only authorized Managers can access registration requests.',
      });
      return;
    }

    if (req.method === 'GET') {
      const parsed = new URL(req.url || '/api/admin/registrations', 'http://localhost');
      const status = parsed.searchParams.get('status') || 'all';
      const result = await listRegistrationProfiles(user, status);
      sendJson(res, 200, { ...result });
      return;
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const userId = typeof body.userId === 'string' ? body.userId : '';
      const action = typeof body.action === 'string' ? body.action : '';
      if (!VALID_ACTIONS.has(action as RegistrationReviewAction)) {
        sendJson(res, 400, { error: 'Invalid review action.' });
        return;
      }
      const grantRole: UserRole | undefined =
        body.grantRole === 'Manager' || body.grantRole === 'Executive'
          ? body.grantRole
          : undefined;
      const reason = typeof body.reason === 'string' ? body.reason : undefined;
      const rawPerms =
        body.permissions && typeof body.permissions === 'object'
          ? (body.permissions as Record<string, unknown>)
          : undefined;

      const updated = await reviewRegistrationProfile(user, managerProfile, {
        userId,
        action: action as RegistrationReviewAction,
        grantRole,
        reason,
        permissions: rawPerms
          ? {
              canEditCustomers:
                typeof rawPerms.canEditCustomers === 'boolean'
                  ? rawPerms.canEditCustomers
                  : undefined,
              canEditProducts:
                typeof rawPerms.canEditProducts === 'boolean'
                  ? rawPerms.canEditProducts
                  : undefined,
              canCancelBills:
                typeof rawPerms.canCancelBills === 'boolean' ? rawPerms.canCancelBills : undefined,
            }
          : undefined,
      });

      sendJson(res, 200, { ok: true, profile: updated });
      return;
    }

    res.setHeader('Allow', 'GET, PATCH');
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('/api/admin/registrations error:', error);
    sendJson(res, 500, { error: 'Registration request operation failed.' });
  }
}
