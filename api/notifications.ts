import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  HttpError,
  listUserNotifications,
  markNotificationsRead,
} from '../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../src/lib/supabase-server.ts';
import { verifyBearerHeader } from '../src/middleware/auth.ts';
import { readJsonBody, sendJson } from './_cloudinary.ts';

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

    if (req.method === 'GET') {
      const result = await listUserNotifications(user);
      sendJson(res, 200, { ...result });
      return;
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const markAll = Boolean(body.markAll);
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is string => typeof x === 'string')
        : typeof body.id === 'string'
          ? [body.id]
          : [];
      const result = await markNotificationsRead(user, { ids, markAll });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    res.setHeader('Allow', 'GET, PATCH');
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('/api/notifications error:', error);
    sendJson(res, 500, { error: 'Notification operation failed.' });
  }
}
