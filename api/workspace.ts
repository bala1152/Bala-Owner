import type { IncomingMessage, ServerResponse } from 'node:http';
import { getOrSyncUserProfile, HttpError } from '../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../src/lib/supabase-server.ts';
import {
  loadUserWorkspace,
  saveUserWorkspace,
  validateWorkspacePayload,
} from '../src/lib/supabase-workspace.ts';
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
    console.error('Workspace auth verification failed:', error);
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
      const workspace = await loadUserWorkspace(authenticatedUser);
      sendJson(res, 200, { workspace });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const localSeed = validateWorkspacePayload(body.workspace ?? body);
      const workspace = await loadUserWorkspace(authenticatedUser, localSeed);
      sendJson(res, 200, { workspace });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const valid = validateWorkspacePayload(body.workspace ?? body);
      if (!valid) {
        sendJson(res, 400, { error: 'Invalid workspace payload.' });
        return;
      }
      await saveUserWorkspace(authenticatedUser.accessToken, valid);
      sendJson(res, 200, { ok: true });
      return;
    }

    res.setHeader('Allow', 'GET, POST, PUT');
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('Workspace API error:', error);
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Database request failed.',
    });
  }
}
