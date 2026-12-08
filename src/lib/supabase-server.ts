import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedAnonKey = '';
let cachedAnonClient: SupabaseClient | null = null;
let cachedAdminKey = '';
let cachedAdminClient: SupabaseClient | null = null;

interface VerifiedTokenEntry {
  user: { id: string; email: string; name?: string };
  expiresAt: number;
}

const TOKEN_CACHE_TTL_MS = 20_000;
const TOKEN_CACHE_MAX = 500;
const verifiedTokenCache = new Map<string, VerifiedTokenEntry>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseJwtExpMs(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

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
  const cacheKey = `${url}|${anonKey}`;
  if (cachedAnonClient && cachedAnonKey === cacheKey) {
    return cachedAnonClient;
  }
  cachedAnonKey = cacheKey;
  cachedAnonClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedAnonClient;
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
  const cacheKey = `${url}|${serviceRoleKey}`;
  if (cachedAdminClient && cachedAdminKey === cacheKey) {
    return cachedAdminClient;
  }
  cachedAdminKey = cacheKey;
  cachedAdminClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedAdminClient;
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<{
  id: string;
  email: string;
  name?: string;
} | null> {
  const now = Date.now();
  const tokenHash = hashToken(accessToken);
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }
  if (cached) {
    verifiedTokenCache.delete(tokenHash);
  }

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
  const verified = {
    id: data.user.id,
    email: (data.user.email || '').trim().toLowerCase(),
    name: fullName,
  };

  const jwtExp = parseJwtExpMs(accessToken);
  const expiresAt = jwtExp
    ? Math.min(now + TOKEN_CACHE_TTL_MS, jwtExp - 1000)
    : now + TOKEN_CACHE_TTL_MS;
  if (expiresAt > now) {
    if (verifiedTokenCache.size >= TOKEN_CACHE_MAX) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }
    verifiedTokenCache.set(tokenHash, { user: verified, expiresAt });
  }

  return verified;
}
