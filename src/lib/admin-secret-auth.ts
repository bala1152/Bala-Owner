import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { getInitialManagerEmail, HttpError } from './supabase-auth-admin.ts';
import {
  createAdminSupabaseClient,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from './supabase-server.ts';

interface StoredStaffCode {
  id: string;
  staffId?: string;
  staffName: string;
  salt: string;
  hash: string;
  length: number;
  lastTwo: string;
  createdAt: string;
  createdBy: string;
  lastUsedAt?: string;
}

export interface StaffCodeSummary {
  id: string;
  staffId?: string;
  staffName: string;
  maskedHint: string;
  length: number;
  createdAt: string;
  createdBy: string;
  lastUsedAt?: string;
}

export interface StaffCodesStatus {
  configured: boolean;
  codes: StaffCodeSummary[];
}

const CODE_REGEX = /^\d{4,12}$/;
const MAX_STAFF_CODES = 50;
const MAX_STAFF_NAME_LEN = 60;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 5 * 60 * 1000;
const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

let cachedManagerUserId: { email: string; id: string; expiresAt: number } | null = null;

function hashSecret(code: string, salt: string): string {
  return crypto.scryptSync(code, salt, 64).toString('hex');
}

function verifySecretHash(code: string, salt: string, hash: string): boolean {
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(code, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function buildMaskedHint(length: number, lastTwo: string): string {
  const dots = '•'.repeat(Math.max(2, length - lastTwo.length));
  return `${dots}${lastTwo}`;
}

function toSummary(item: StoredStaffCode): StaffCodeSummary {
  return {
    id: item.id,
    ...(item.staffId ? { staffId: item.staffId } : {}),
    staffName: item.staffName,
    maskedHint: buildMaskedHint(item.length, item.lastTwo),
    length: item.length,
    createdAt: item.createdAt,
    createdBy: item.createdBy,
    ...(item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
  };
}

export function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallback?: string,
): string {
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
      `Too many incorrect staff code attempts. Please try again in ${waitMin} minute${waitMin === 1 ? '' : 's'}.`,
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

function parseStaffCodes(appMetadata: unknown): StoredStaffCode[] {
  if (!appMetadata || typeof appMetadata !== 'object') return [];
  const raw = (appMetadata as Record<string, unknown>).staff_login_codes;
  if (!Array.isArray(raw)) return [];

  const result: StoredStaffCode[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.id !== 'string' ||
      !obj.id ||
      typeof obj.salt !== 'string' ||
      !obj.salt ||
      typeof obj.hash !== 'string' ||
      !obj.hash
    ) {
      continue;
    }
    result.push({
      id: obj.id,
      ...(typeof obj.staffId === 'string' && obj.staffId ? { staffId: obj.staffId } : {}),
      staffName:
        typeof obj.staffName === 'string' && obj.staffName.trim()
          ? obj.staffName.trim().slice(0, MAX_STAFF_NAME_LEN)
          : 'Staff',
      salt: obj.salt,
      hash: obj.hash,
      length: typeof obj.length === 'number' ? obj.length : 6,
      lastTwo: typeof obj.lastTwo === 'string' ? obj.lastTwo : '',
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : '',
      createdBy: typeof obj.createdBy === 'string' ? obj.createdBy : 'Manager',
      ...(typeof obj.lastUsedAt === 'string' && obj.lastUsedAt
        ? { lastUsedAt: obj.lastUsedAt }
        : {}),
    });
  }
  return result;
}

export async function getStaffCodesStatus(): Promise<StaffCodesStatus> {
  const { managerUser } = await getManagerAuthUser();
  const codes = parseStaffCodes(managerUser.app_metadata);
  return {
    configured: codes.length > 0,
    codes: codes.map(toSummary),
  };
}

export async function createOrUpdateStaffCode(input: {
  secretNumber: string;
  staffName: string;
  staffId?: string;
  createdBy: string;
}): Promise<{ status: StaffCodesStatus; created: StaffCodeSummary }> {
  const cleanCode = String(input.secretNumber || '').trim();
  if (!CODE_REGEX.test(cleanCode)) {
    throw new HttpError(
      400,
      'Staff code must contain 4 to 12 digits (numbers only).',
      'INVALID_SECRET_FORMAT',
    );
  }

  const cleanName = String(input.staffName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_STAFF_NAME_LEN);
  if (!cleanName) {
    throw new HttpError(400, 'Please select or enter a staff name.', 'INVALID_STAFF_NAME');
  }

  const cleanStaffId =
    typeof input.staffId === 'string' && input.staffId.trim()
      ? input.staffId.trim().slice(0, 64)
      : undefined;

  const { adminClient, managerUser } = await getManagerAuthUser();
  const existing = parseStaffCodes(managerUser.app_metadata);

  // Prevent duplicate code across different staff entries
  const duplicate = existing.find((item) => {
    const isSameTarget = cleanStaffId
      ? item.staffId === cleanStaffId
      : item.staffName.toLowerCase() === cleanName.toLowerCase();
    if (isSameTarget) return false;
    return verifySecretHash(cleanCode, item.salt, item.hash);
  });
  if (duplicate) {
    throw new HttpError(
      409,
      'This staff code is already used by another staff member. Choose a different code.',
      'DUPLICATE_STAFF_CODE',
    );
  }

  const replaceIdx = existing.findIndex((item) =>
    cleanStaffId
      ? item.staffId === cleanStaffId
      : item.staffName.toLowerCase() === cleanName.toLowerCase(),
  );

  if (replaceIdx === -1 && existing.length >= MAX_STAFF_CODES) {
    throw new HttpError(
      400,
      `Maximum ${MAX_STAFF_CODES} active staff codes allowed. Delete an unused code first.`,
      'MAX_CODES_REACHED',
    );
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashSecret(cleanCode, salt);
  const nowIso = new Date().toISOString();

  const nextEntry: StoredStaffCode = {
    id: replaceIdx >= 0 ? existing[replaceIdx].id : `sc_${crypto.randomBytes(8).toString('hex')}`,
    ...(cleanStaffId ? { staffId: cleanStaffId } : {}),
    staffName: cleanName,
    salt,
    hash,
    length: cleanCode.length,
    lastTwo: cleanCode.slice(-2),
    createdAt: nowIso,
    createdBy: input.createdBy.trim() || 'Manager',
  };

  const nextList = [...existing];
  if (replaceIdx >= 0) {
    nextList[replaceIdx] = nextEntry;
  } else {
    nextList.unshift(nextEntry);
  }

  const existingMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  existingMeta.staff_login_codes = nextList;
  // Clear legacy single code so only Staff Management codes are used for Admin Login
  existingMeta.admin_secret_code = null;

  const { error } = await adminClient.auth.admin.updateUserById(managerUser.id, {
    app_metadata: existingMeta,
  });

  if (error) {
    if (isTimeoutOrUpstreamError(error)) {
      throw new SupabaseUpstreamError(
        504,
        'Supabase timed out while saving the staff code. Please retry.',
        'SUPABASE_TIMEOUT',
      );
    }
    throw new HttpError(500, 'Failed to save staff code.');
  }

  return {
    status: {
      configured: nextList.length > 0,
      codes: nextList.map(toSummary),
    },
    created: toSummary(nextEntry),
  };
}

export async function revokeStaffCode(codeId?: string): Promise<StaffCodesStatus> {
  const { adminClient, managerUser } = await getManagerAuthUser();
  const existing = parseStaffCodes(managerUser.app_metadata);
  const cleanId = typeof codeId === 'string' ? codeId.trim() : '';

  const nextList = cleanId ? existing.filter((item) => item.id !== cleanId) : [];

  const existingMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  existingMeta.staff_login_codes = nextList;
  existingMeta.admin_secret_code = null;

  const { error } = await adminClient.auth.admin.updateUserById(managerUser.id, {
    app_metadata: existingMeta,
  });

  if (error) {
    throw new HttpError(500, 'Failed to delete staff code.');
  }

  return {
    configured: nextList.length > 0,
    codes: nextList.map(toSummary),
  };
}

export async function loginWithAdminSecretCode(
  rawCode: string,
  clientIp: string,
): Promise<{ accessToken: string; refreshToken: string; staffName: string }> {
  checkRateLimit(clientIp);

  const clean = String(rawCode || '').trim();
  if (!CODE_REGEX.test(clean)) {
    recordFailedAttempt(clientIp);
    throw new HttpError(401, 'Invalid staff code.', 'INVALID_SECRET');
  }

  const { adminClient, managerUser, managerEmail } = await getManagerAuthUser();
  const codes = parseStaffCodes(managerUser.app_metadata);
  if (!codes.length) {
    throw new HttpError(
      403,
      'No staff code is created yet. Ask the Manager to create a staff code in Staff Management.',
      'SECRET_NOT_CONFIGURED',
    );
  }

  // Check all staff codes in the list without short-circuiting timing
  let matched: StoredStaffCode | null = null;
  for (const item of codes) {
    if (verifySecretHash(clean, item.salt, item.hash) && !matched) {
      matched = item;
    }
  }

  if (!matched) {
    recordFailedAttempt(clientIp);
    throw new HttpError(401, 'Invalid staff code. Please check and try again.', 'INVALID_SECRET');
  }

  clearFailedAttempts(clientIp);

  // Mint a genuine Supabase Auth session for the shop workspace without exposing Manager's password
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

  // Record lastUsedAt on the matched staff code (non-blocking)
  const usedIso = new Date().toISOString();
  const updatedCodes = codes.map((item) =>
    item.id === matched!.id ? { ...item, lastUsedAt: usedIso } : item,
  );
  const updatedMeta =
    managerUser.app_metadata && typeof managerUser.app_metadata === 'object'
      ? { ...(managerUser.app_metadata as Record<string, unknown>) }
      : {};
  updatedMeta.staff_login_codes = updatedCodes;
  void adminClient.auth.admin
    .updateUserById(managerUser.id, { app_metadata: updatedMeta })
    .catch(() => undefined);

  return {
    accessToken: otpData.session.access_token,
    refreshToken: otpData.session.refresh_token,
    staffName: matched.staffName,
  };
}
