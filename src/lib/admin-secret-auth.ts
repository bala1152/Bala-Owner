import crypto from 'node:crypto';
import { createClient, type User } from '@supabase/supabase-js';
import { getInitialManagerEmail, HttpError } from './supabase-auth-admin.ts';
import {
  createAdminSupabaseClient,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from './supabase-server.ts';
import { DEFAULT_INITIAL_MANAGER_EMAIL } from '../utils/rbac.ts';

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

/**
 * Loads all approved Manager Auth users (checking `public.profiles` + configured/default Manager emails)
 * so staff codes remain consistent across Preview and Production even if `INITIAL_MANAGER_EMAIL` differs.
 */
async function getApprovedManagerAuthUsers(preferredUserId?: string) {
  const adminClient = createAdminSupabaseClient();
  if (!adminClient) {
    throw new HttpError(
      503,
      'Server admin key (SUPABASE_SERVICE_ROLE_KEY) is not configured.',
      'ADMIN_NOT_CONFIGURED',
    );
  }

  const targetEmails = new Set<string>([
    getInitialManagerEmail(),
    DEFAULT_INITIAL_MANAGER_EMAIL.trim().toLowerCase(),
  ]);
  const managerIds = new Set<string>();
  if (preferredUserId && preferredUserId.trim()) {
    managerIds.add(preferredUserId.trim());
  }

  try {
    // Include all approved Manager profiles from public.profiles
    const { data: mgrRows } = await adminClient
      .from('profiles')
      .select('id, email')
      .eq('role', 'Manager')
      .eq('approval_status', 'Approved')
      .limit(20);

    if (Array.isArray(mgrRows)) {
      for (const row of mgrRows) {
        if (typeof row.id === 'string' && row.id) managerIds.add(row.id);
        if (typeof row.email === 'string' && row.email.trim()) {
          targetEmails.add(row.email.trim().toLowerCase());
        }
      }
    }

    const foundById = new Map<string, User>();

    // Fast direct fetch by ID for known manager IDs
    await Promise.all(
      Array.from(managerIds).map(async (id) => {
        const { data, error } = await adminClient.auth.admin.getUserById(id);
        if (!error && data?.user && data.user.email) {
          foundById.set(data.user.id, data.user);
        }
      }),
    );

    // Ensure configured/default Manager emails are also resolved if missing from profiles query
    const missingEmails = Array.from(targetEmails).filter(
      (email) =>
        !Array.from(foundById.values()).some(
          (u) => (u.email || '').trim().toLowerCase() === email,
        ),
    );

    if (missingEmails.length > 0) {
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
          if (foundById.size > 0) break;
          throw new HttpError(500, 'Unable to access account directory.');
        }
        const users = data?.users || [];
        for (const u of users) {
          const em = (u.email || '').trim().toLowerCase();
          if (em && targetEmails.has(em)) {
            foundById.set(u.id, u);
          }
        }
        const stillMissing = missingEmails.some(
          (email) =>
            !Array.from(foundById.values()).some(
              (u) => (u.email || '').trim().toLowerCase() === email,
            ),
        );
        if (!stillMissing || users.length < perPage) break;
        page += 1;
      }
    }

    const managerUsers = Array.from(foundById.values());
    if (!managerUsers.length) {
      throw new HttpError(404, 'Manager account is not provisioned yet.', 'MANAGER_NOT_FOUND');
    }

    // Order so preferredUserId (or initial manager email) is first
    const initEmail = getInitialManagerEmail();
    managerUsers.sort((a, b) => {
      if (preferredUserId) {
        if (a.id === preferredUserId) return -1;
        if (b.id === preferredUserId) return 1;
      }
      const aInit = (a.email || '').trim().toLowerCase() === initEmail;
      const bInit = (b.email || '').trim().toLowerCase() === initEmail;
      if (aInit && !bInit) return -1;
      if (bInit && !aInit) return 1;
      return 0;
    });

    return { adminClient, managerUsers, primaryUser: managerUsers[0] };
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

function collectUniqueSummaries(managerUsers: User[]): StaffCodeSummary[] {
  const seen = new Set<string>();
  const summaries: StaffCodeSummary[] = [];
  for (const user of managerUsers) {
    for (const code of parseStaffCodes(user.app_metadata)) {
      if (seen.has(code.id)) continue;
      seen.add(code.id);
      summaries.push(toSummary(code));
    }
  }
  return summaries;
}

export async function getStaffCodesStatus(preferredUserId?: string): Promise<StaffCodesStatus> {
  const { managerUsers } = await getApprovedManagerAuthUsers(preferredUserId);
  const codes = collectUniqueSummaries(managerUsers);
  return {
    configured: codes.length > 0,
    codes,
  };
}

export async function createOrUpdateStaffCode(input: {
  secretNumber: string;
  staffName: string;
  staffId?: string;
  createdBy: string;
  managerUserId?: string;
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

  const { adminClient, managerUsers, primaryUser } = await getApprovedManagerAuthUsers(
    input.managerUserId,
  );

  // Check duplicate code across all approved Manager accounts
  for (const mgr of managerUsers) {
    const list = parseStaffCodes(mgr.app_metadata);
    const duplicate = list.find((item) => {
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
  }

  // Prefer updating the Manager account that already holds this staff entry, else primaryUser
  let targetUser = primaryUser;
  for (const mgr of managerUsers) {
    const list = parseStaffCodes(mgr.app_metadata);
    if (
      list.some((item) =>
        cleanStaffId
          ? item.staffId === cleanStaffId
          : item.staffName.toLowerCase() === cleanName.toLowerCase(),
      )
    ) {
      targetUser = mgr;
      break;
    }
  }

  const existing = parseStaffCodes(targetUser.app_metadata);
  const replaceIdx = existing.findIndex((item) =>
    cleanStaffId
      ? item.staffId === cleanStaffId
      : item.staffName.toLowerCase() === cleanName.toLowerCase(),
  );

  const totalCount = collectUniqueSummaries(managerUsers).length;
  if (replaceIdx === -1 && totalCount >= MAX_STAFF_CODES) {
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
    targetUser.app_metadata && typeof targetUser.app_metadata === 'object'
      ? { ...(targetUser.app_metadata as Record<string, unknown>) }
      : {};
  existingMeta.staff_login_codes = nextList;
  existingMeta.admin_secret_code = null;

  const { error } = await adminClient.auth.admin.updateUserById(targetUser.id, {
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

  // Reflect updated metadata locally when building response
  targetUser.app_metadata = existingMeta;
  const allCodes = collectUniqueSummaries(managerUsers);

  return {
    status: {
      configured: allCodes.length > 0,
      codes: allCodes,
    },
    created: toSummary(nextEntry),
  };
}

export async function revokeStaffCode(
  codeId?: string,
  preferredUserId?: string,
): Promise<StaffCodesStatus> {
  const { adminClient, managerUsers } = await getApprovedManagerAuthUsers(preferredUserId);
  const cleanId = typeof codeId === 'string' ? codeId.trim() : '';

  for (const mgr of managerUsers) {
    const existing = parseStaffCodes(mgr.app_metadata);
    const nextList = cleanId ? existing.filter((item) => item.id !== cleanId) : [];
    const hadLegacy = Boolean(
      mgr.app_metadata &&
        typeof mgr.app_metadata === 'object' &&
        (mgr.app_metadata as Record<string, unknown>).admin_secret_code,
    );
    if (nextList.length === existing.length && !hadLegacy) continue;

    const existingMeta =
      mgr.app_metadata && typeof mgr.app_metadata === 'object'
        ? { ...(mgr.app_metadata as Record<string, unknown>) }
        : {};
    existingMeta.staff_login_codes = nextList;
    existingMeta.admin_secret_code = null;

    const { error } = await adminClient.auth.admin.updateUserById(mgr.id, {
      app_metadata: existingMeta,
    });
    if (error) {
      throw new HttpError(500, 'Failed to delete staff code.');
    }
    mgr.app_metadata = existingMeta;
  }

  const allCodes = collectUniqueSummaries(managerUsers);
  return {
    configured: allCodes.length > 0,
    codes: allCodes,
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

  const { adminClient, managerUsers } = await getApprovedManagerAuthUsers();

  const entries: Array<{ user: User; codes: StoredStaffCode[] }> = managerUsers.map((user) => ({
    user,
    codes: parseStaffCodes(user.app_metadata),
  }));
  const totalCodes = entries.reduce((acc, e) => acc + e.codes.length, 0);

  if (totalCodes === 0) {
    throw new HttpError(
      403,
      'No staff code is created yet. Ask the Manager to create a staff code in Add Staff.',
      'SECRET_NOT_CONFIGURED',
    );
  }

  // Check all staff codes across approved Manager accounts without short-circuiting timing
  let matchedUser: User | null = null;
  let matchedCodes: StoredStaffCode[] = [];
  let matched: StoredStaffCode | null = null;

  for (const entry of entries) {
    for (const item of entry.codes) {
      if (verifySecretHash(clean, item.salt, item.hash) && !matched) {
        matched = item;
        matchedUser = entry.user;
        matchedCodes = entry.codes;
      }
    }
  }

  if (!matched || !matchedUser || !matchedUser.email) {
    recordFailedAttempt(clientIp);
    throw new HttpError(401, 'Invalid staff code. Please check and try again.', 'INVALID_SECRET');
  }

  clearFailedAttempts(clientIp);

  // Mint a genuine Supabase Auth session for the matched Manager's workspace
  const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
    type: 'magiclink',
    email: matchedUser.email,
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
  const updatedCodes = matchedCodes.map((item) =>
    item.id === matched!.id ? { ...item, lastUsedAt: usedIso } : item,
  );
  const updatedMeta =
    matchedUser.app_metadata && typeof matchedUser.app_metadata === 'object'
      ? { ...(matchedUser.app_metadata as Record<string, unknown>) }
      : {};
  updatedMeta.staff_login_codes = updatedCodes;
  void adminClient.auth.admin
    .updateUserById(matchedUser.id, { app_metadata: updatedMeta })
    .catch(() => undefined);

  return {
    accessToken: otpData.session.access_token,
    refreshToken: otpData.session.refresh_token,
    staffName: matched.staffName,
  };
}
