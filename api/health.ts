import type { IncomingMessage, ServerResponse } from 'node:http';
import { getManagerProvisionStatus } from '../src/lib/supabase-auth-admin.ts';
import { getSupabaseServerStatus } from '../src/lib/supabase-server.ts';
import { getCloudinaryStatus, sendJson } from './_cloudinary.ts';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  const cloudinary = getCloudinaryStatus();
  const supabase = getSupabaseServerStatus();
  const manager = getManagerProvisionStatus();

  sendJson(res, 200, {
    ok: true,
    supabaseConfigured: supabase.configured,
    supabaseAdminConfigured: supabase.adminConfigured,
    initialManagerPasswordConfigured: supabase.initialManagerPasswordConfigured,
    initialManagerProvisioned: manager.provisioned,
    initialManagerProfileLinked: manager.profileLinked,
    initialManagerEmailConfirmed: manager.emailConfirmed,
    initialManagerAccountActive: manager.accountActive,
    initialManagerPasswordReset: manager.passwordResetPerformed,
    initialManagerLoginVerified: manager.loginVerified,
    initialManagerRoleVerified: manager.managerRoleVerified,
    initialManagerPreviousIssue: manager.previousIssue,
    cloudinaryConfigured: cloudinary.configured,
    cloudinaryFolder: cloudinary.rootFolder,
  });
}
