import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function getSupabaseServerConfig(): { url: string; anonKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return { url, anonKey };
}

export function getSupabaseServerStatus(): { configured: boolean } {
  const { url, anonKey } = getSupabaseServerConfig();
  return { configured: Boolean(url && anonKey) };
}

export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    throw new Error('Supabase server environment variables are not configured.');
  }
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<{
  id: string;
  email: string;
  name?: string;
} | null> {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    throw new Error('Supabase server environment variables are not configured.');
  }
  const authClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  const { data, error } = await authClient.auth.getUser(accessToken);
  if (error || !data.user) {
    return null;
  }
  const meta = data.user.user_metadata as Record<string, unknown> | undefined;
  const fullName =
    typeof meta?.full_name === 'string'
      ? meta.full_name
      : typeof meta?.name === 'string'
        ? meta.name
        : undefined;
  return {
    id: data.user.id,
    email: data.user.email || '',
    name: fullName,
  };
}
