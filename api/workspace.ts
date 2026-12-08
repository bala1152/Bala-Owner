import type { IncomingMessage, ServerResponse } from 'node:http';
import { getOrSyncUserProfile, HttpError } from '../src/lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from '../src/lib/supabase-server.ts';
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

  const startedAt = Date.now();
  let authenticatedUser;
  try {
    authenticatedUser = await verifyBearerHeader(req.headers.authorization);
  } catch (error) {
    if (error instanceof SupabaseUpstreamError) {
      console.error(`[api/workspace] auth upstream=${error.status} ms=${Date.now() - startedAt}`);
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (isTimeoutOrUpstreamError(error)) {
      console.error(`[api/workspace] auth timeout ms=${Date.now() - startedAt}`);
      sendJson(res, 504, {
        error: 'Supabase authentication timed out. Please retry in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error('Workspace auth verification failed:', error instanceof Error ? error.message : 'unknown');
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
    const elapsedMs = Date.now() - startedAt;
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
      console.error(`[api/workspace] timeout ms=${elapsedMs}`);
      sendJson(res, 504, {
        error: 'Database request timed out. Please retry in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error(`[api/workspace] error ms=${elapsedMs}:`, error instanceof Error ? error.message : 'unknown');
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Database request failed.',
    });
  }
}
