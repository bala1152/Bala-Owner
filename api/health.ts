import type { IncomingMessage, ServerResponse } from 'node:http';
import { getSupabaseServerStatus } from '../src/lib/supabase-server.ts';
import { getCloudinaryStatus, sendJson } from './_cloudinary.ts';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  const cloudinary = getCloudinaryStatus();
  const supabase = getSupabaseServerStatus();
  sendJson(res, 200, {
    ok: true,
    supabaseConfigured: supabase.configured,
    cloudinaryConfigured: cloudinary.configured,
    cloudinaryFolder: cloudinary.rootFolder,
  });
}
