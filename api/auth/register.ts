import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ensureInitialManagerProvisioned,
  HttpError,
  registerUserAccount,
} from '../../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../../src/lib/supabase-server.ts';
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
    sendJson(res, 503, {
      error: 'Authentication service is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.',
    });
    return;
  }

  try {
    // Ensure initial Manager exists before notifying managers of a new signup
    await ensureInitialManagerProvisioned();
    const body = await readJsonBody(req);
    const result = await registerUserAccount({
      fullName: typeof body.fullName === 'string' ? body.fullName : '',
      email: typeof body.email === 'string' ? body.email : '',
      password: typeof body.password === 'string' ? body.password : '',
      confirmPassword: typeof body.confirmPassword === 'string' ? body.confirmPassword : '',
      requestedRole: typeof body.requestedRole === 'string' ? body.requestedRole : 'Executive',
    });
    sendJson(res, 201, { ...result });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('POST /api/auth/register failed:', error);
    sendJson(res, 500, { error: 'Unable to complete registration. Please try again.' });
  }
}
