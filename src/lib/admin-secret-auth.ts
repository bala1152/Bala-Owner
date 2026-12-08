import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getInitialManagerEmail, HttpError } from './supabase-auth-admin.ts';
import {
  createAdminSupabaseClient,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from './supabase-server.ts';

interface StoredAdminSecret {
  salt: string;
  hash: string;
  length: number;
  lastTwo: string;
  updatedAt: string;
  updatedBy: string;
  lastUsedAt?: string;
}

export interface AdminSecretStatus {
  configured: boolean;
  maskedHint?: string;
  length?: number;
  updatedAt?: string;
  updatedBy?: string;
  lastUsedAt?: string;
}

const SECRET_REGEX = /^\d{4,12}$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 5 * 60 * 1000;
const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

let cachedManagerUserId: { email: string; id: string; expiresAt: number } | null = null;

function hashSecret(secretNumber: string, salt: string): string {
  return crypto.scryptSync(secretNumber, salt, 64).toString('hex');
}

function verifySecretHash(secretNumber: string, stored: StoredAdminSecret): boolean {
  if (!stored.salt || !stored.hash) return false;
  const derived = crypto.scryptSync(secretNumber, stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function buildMaskedHint(length: number, lastTwo: string): string {
  const dots = '•'.repeat(Math.max(2, length - lastTwo.length));
  return `${dots}${lastTwo}`;
}

export function extractClientIp(headers: Record<string, string | string[] | undefined>, fallback?: string): string {
  const xff = headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  if (raw && typeof raw === 'string') {
    const first = raw.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers['x-real-ip'];
  const real = Array.isArray(realIp) ? realIp[0] : realIp;
  if (real && typeof real === 'string' && real.trim()) return real.trim();
  return fallback || 'unknown';
}

function checkRateLimit(ip: string): void {
  const now = Date.now();
  const entry = failedAttemptsByIp.get(ip);
  if (!entry) return;
  if (now >= entry.resetAt) {
    failedAttemptsByIp.delete(ip);
    return;
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    const waitMin = Math.max(1, Math.ceil((entry.resetAt - now) / 60_000));
    throw new HttpError(
      429,
      `Too many incorrect secret number attempts. Please try again in ${waitMin} minute${waitMin === 1 ? '' : 's'}.`,
      'RATE_LIMITED',
    );
  }
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const existing = failedAttemptsByIp.get(ip);
  if (!existing || now >= existing.resetAt) {
    if (failedAttemptsByIp.size >= 1000) {
      const oldest = failedAttemptsByIp.keys().next().value;
      if (oldest) failedAttemptsByIp.delete(oldest);
    }
    failedAttemptsByIp.set(ip, { count: 1, resetAt: now + LOCK_WINDOW_MS });
    return;
  }
  existing.count += 1;
}

function clearFailedAttempts(ip: string): void {
  failedAttemptsByIp.delete(ip);
}

async function getManagerAuthUser() {
  const adminClient = createAdminSupabaseClient();
  if (!adminClient) {
    throw new HttpError(
      503,
      'Server admin key (SUPABASE_SERVICE_ROLE_KEY) is not configured.',
      'ADMIN_NOT_CONFIGURED',
    );
  }
  const managerEmail = getInitialManagerEmail();

  try {
    if (
      cachedManagerUserId &&
      cachedManagerUserId.email === managerEmail &&
      cachedManagerUserId.expiresAt > Date.now()
    ) {
      const { data, error } = await adminClient.auth.admin.getUserById(cachedManagerUserId.id);
      if (!error && data?.user) {
        return { adminClient, managerUser: data.user, managerEmail };
      }
      cachedManagerUserId = null;
    }

    let page = 1;
    const perPage = 200;
    while (page <= 10) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        if (isTimeoutOrUpstreamError(error)) {
          throw new SupabaseUpstreamError(
            504,
            'Supabase service timed out. Please try again in a moment.',
            'SUPABASE_TIMEOUT',
          );
        }
        throw new HttpError(500, 'Unable to access account directory.');
      }
      const users = data?.users || [];
      const found = users.find((u) => (u.email || '').trim().toLowerCase() === managerEmail);
      if (found) {
        cachedManagerUserId = {
          email: managerEmail,
          id: found.id,
          expiresAt: Date.now() + 10 * 60_000,
        };
        return { adminClient, managerUser: found, managerEmail };
      }
      if (users.length < perPage) break;
      page += 1;
    }
  } catch (err) {
    if (err instanceof HttpError || err instanceof SupabaseUpstreamError) throw err;
    if (isTimeoutOrUpstreamError(err)) {
      throw new SupabaseUpstreamError(
        504,
        'Supabase service timed out. Please try again in a moment.',
        'SUPABASE_TIMEOUT',
      );
    }
    throw new HttpError(500, 'Unable to read Manager account settings.');
  }

  throw new HttpError(404, 'Manager account is not provisioned yet.', 'MANAGER_NOT_FOUND');
}

function parseStoredSecret(appMetadata: unknown): StoredAdminSecret | null {
  if (!appMetadata || typeof appMetadata !== 'object') return null;
  const raw = (appMetadata as Record<string, unknown>).admin_secret_code;
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.salt !== 'string' || typeof obj.hash !== 'string') return null;
  if (!obj.salt || !obj.hash) return null;
  return {
    salt: obj.salt,
    hash: obj.hash,
    length: typeof obj.length === 'number' ? obj.length : 6,
    lastTwo: typeof obj.lastTwo === 'string' ? obj.lastTwo : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : 'Manager',
    lastUsedAt: typeof obj.lastUsedAt === 'string' ? obj.lastUsedAt : undefined,
  };
}

export async function getAdminSecretStatus(): Promise<AdminSecretStatus> {
  const { managerUser } = await getManagerAuthUser();
  const stored = parseStoredSecret(managerUser.app_metadata);
  if (!stored) {
    return { configured: false };
  }
  return {
    configured: true,
    maskedHint: buildMaskedHint(stored.length, stored.lastTwo),
    length: stored.length,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
    lastUsedAt: stored.lastUsedAt,
  };
}

export async function setAdminSecretCode(
  rawSecret: string,
  updatedBy: string,
): Promise<AdminSecretStatus> {
  const clean = String(rawSecret || '').trim();
  if (!SECRET_REGEX.test(clean)) {
    throw new HttpError(
      400,
      'Secret number must contain 4 to 12 digits (numbers only).',
      'INVALID_SECRET_FORMAT',
    );
  }

  const { adminClient, managerUser } = await getManagerAuthUser();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashSecret(clean, salt);
  const nowIso = new Date().toISOString();
  const lastTwo = clean.slice(-2);

  const nextSecret: StoredAdminSecret = {
    salt,
    hash,
    length: clean.length,
    lastTwo,
    updatedAt: nowIso,
    updatedBy: updatedBy.trim() || 'Manager',
  };

  const existingMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  existingMeta.admin_secret_code = nextSecret;

  const { error } = await adminClient.auth.admin.updateUserById(managerUser.id, {
    app_metadata: existingMeta,
  });

  if (error) {
    if (isTimeoutOrUpstreamError(error)) {
      throw new SupabaseUpstreamError(
        504,
        'Supabase timed out while saving the secret number. Please retry.',
        'SUPABASE_TIMEOUT',
      );
    }
    throw new HttpError(500, 'Failed to save Admin secret number.');
  }

  return {
    configured: true,
    maskedHint: buildMaskedHint(nextSecret.length, nextSecret.lastTwo),
    length: nextSecret.length,
    updatedAt: nextSecret.updatedAt,
    updatedBy: nextSecret.updatedBy,
  };
}

export async function revokeAdminSecretCode(): Promise<AdminSecretStatus> {
  const { adminClient, managerUser } = await getManagerAuthUser();
  const existingMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  existingMeta.admin_secret_code = null;

  const { error } = await adminClient.auth.admin.updateUserById(managerUser.id, {
    app_metadata: existingMeta,
  });

  if (error) {
    throw new HttpError(500, 'Failed to remove Admin secret number.');
  }

  return { configured: false };
}

export async function loginWithAdminSecretCode(
  rawSecret: string,
  clientIp: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  checkRateLimit(clientIp);

  const clean = String(rawSecret || '').trim();
  if (!SECRET_REGEX.test(clean)) {
    recordFailedAttempt(clientIp);
    throw new HttpError(401, 'Invalid secret number.', 'INVALID_SECRET');
  }

  const { adminClient, managerUser, managerEmail } = await getManagerAuthUser();
  const stored = parseStoredSecret(managerUser.app_metadata);
  if (!stored) {
    throw new HttpError(
      403,
      'Admin secret number is not created yet. Ask the Manager to create one in Settings.',
      'SECRET_NOT_CONFIGURED',
    );
  }

  const matches = verifySecretHash(clean, stored);
  if (!matches) {
    recordFailedAttempt(clientIp);
    throw new HttpError(401, 'Invalid secret number. Please check and try again.', 'INVALID_SECRET');
  }

  clearFailedAttempts(clientIp);

  // Mint a genuine Supabase Auth session for the shop workspace without touching or exposing Manager's password
  const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
    type: 'magiclink',
    email: managerEmail,
  });

  const tokenHash = linkData?.properties?.hashed_token;
  if (linkErr || !tokenHash) {
    throw new HttpError(500, 'Unable to start Admin session. Please try again.');
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnon = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  const ephemeralClient = createClient(supabaseUrl, supabaseAnon, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: otpData, error: otpErr } = await ephemeralClient.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'magiclink',
  });

  if (otpErr || !otpData?.session?.access_token || !otpData?.session?.refresh_token) {
    throw new HttpError(500, 'Unable to verify Admin session. Please try again.');
  }

  // Record lastUsedAt non-blocking
  const updatedMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  updatedMeta.admin_secret_code = {
    ...stored,
    lastUsedAt: new Date().toISOString(),
  };
  void adminClient.auth.admin
    .updateUserById(managerUser.id, { app_metadata: updatedMeta })
    .catch(() => undefined);

  return {
    accessToken: otpData.session.access_token,
    refreshToken: otpData.session.refresh_token,
  };
}
