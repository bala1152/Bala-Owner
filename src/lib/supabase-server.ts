import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function getSupabaseServerConfig(): { url: string; anonKey: string; serviceRoleKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, anonKey, serviceRoleKey };
}

/**
 * Returns strictly public browser-safe Supabase settings (URL + anon/publishable key).
 * NEVER includes SUPABASE_SERVICE_ROLE_KEY.
 */
export function getPublicSupabaseConfig(): {
  configured: boolean;
  url: string;
  anonKey: string;
} {
  const { url, anonKey } = getSupabaseServerConfig();
  const safeUrl = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url) || /^https?:\/\//i.test(url)
    ? url.replace(/\/+$/, '')
    : '';
  return {
    configured: Boolean(safeUrl && anonKey),
    url: safeUrl,
    anonKey: safeUrl ? anonKey : '',
  };
}

export function getSupabaseServerStatus(): {
  configured: boolean;
  adminConfigured: boolean;
  initialManagerPasswordConfigured: boolean;
} {
  const { url, anonKey, serviceRoleKey } = getSupabaseServerConfig();
  return {
    configured: Boolean(url && anonKey),
    adminConfigured: Boolean(url && serviceRoleKey),
    initialManagerPasswordConfigured: Boolean((process.env.INITIAL_MANAGER_PASSWORD || '').trim()),
  };
}

export function createAnonSupabaseClient(): SupabaseClient {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    throw new Error('Supabase server environment variables are not configured.');
  }
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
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

/**
 * Server-side only admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Never import this file from frontend code.
 */
export function createAdminSupabaseClient(): SupabaseClient | null {
  const { url, serviceRoleKey } = getSupabaseServerConfig();
  if (!url || !serviceRoleKey) {
    return null;
  }
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<{
  id: string;
  email: string;
  name?: string;
} | null> {
  const authClient = createAnonSupabaseClient();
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
    email: (data.user.email || '').trim().toLowerCase(),
    name: fullName,
  };
}
