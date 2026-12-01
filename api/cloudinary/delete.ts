import type { IncomingMessage, ServerResponse } from 'node:http';
import { getSupabaseServerStatus } from '../../src/lib/supabase-server.ts';
import { verifyBearerHeader } from '../../src/middleware/auth.ts';
import { handleCloudinaryDelete, readJsonBody, sendJson } from '../_cloudinary.ts';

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
    const user = await verifyBearerHeader(req.headers.authorization);
    if (!user) {
      sendJson(res, 401, { error: 'Unauthorized: Please sign in to delete images.' });
      return;
    }
  } catch {
    sendJson(res, 401, { error: 'Unauthorized: Invalid or expired session.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const result = await handleCloudinaryDelete(req.headers, body);
    sendJson(res, result.status, result.body);
  } catch (err) {
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : 'Invalid request payload.',
    });
  }
}
