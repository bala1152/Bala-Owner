import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPublicSupabaseConfig } from '../../src/lib/supabase-server.ts';
import { sendJson } from '../_cloudinary.ts';

/**
 * Returns strictly public Supabase browser config (Project URL + Anon/Publishable key)
 * so deployments injecting environment variables at runtime can initialize the client cleanly.
 * NEVER exposes SUPABASE_SERVICE_ROLE_KEY.
 */
export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const cfg = getPublicSupabaseConfig();
  if (cfg.configured) {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  }
  sendJson(res, 200, {
    configured: cfg.configured,
    url: cfg.configured ? cfg.url : '',
    anonKey: cfg.configured ? cfg.anonKey : '',
  });
}
