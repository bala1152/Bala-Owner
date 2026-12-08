import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedUser } from '../middleware/auth.ts';
import type {
  AppNotification,
  AppNotificationType,
  ApprovalStatus,
  RegistrationReviewAction,
  UserProfile,
  UserRole,
} from '../types/auth.ts';
import {
  DEFAULT_INITIAL_MANAGER_EMAIL,
  normalizeEmail,
  resolveInitialSignupRoleAndStatus,
  validateRegistrationInput,
} from '../utils/rbac.ts';
import {
  createAdminSupabaseClient,
  createAnonSupabaseClient,
  createUserScopedSupabaseClient,
  isTimeoutOrUpstreamError,
} from './supabase-server.ts';

export class HttpError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getInitialManagerEmail(): string {
  return normalizeEmail(process.env.INITIAL_MANAGER_EMAIL || DEFAULT_INITIAL_MANAGER_EMAIL);
}

function isMissingRbacSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const msg = String((error as { message?: unknown }).message || '');
  const code = String((error as { code?: unknown }).code || '');
  return (
    code === '42703' ||
    code === '42P01' ||
    msg.includes('approval_status') ||
    msg.includes('requested_role') ||
    msg.includes('app_notifications') ||
    msg.includes('schema cache')
  );
}

function mapProfileRow(row: Record<string, unknown>): UserProfile {
  const email = normalizeEmail(String(row.email || ''));
  const rawName = String(row.full_name || row.display_name || '').trim();
  const role: UserRole = row.role === 'Manager' ? 'Manager' : 'Executive';
  const requestedRole: UserRole =
    row.requested_role === 'Manager' ? 'Manager' : role === 'Manager' ? 'Manager' : 'Executive';
  const rawStatus = String(row.approval_status || 'Pending');
  const approvalStatus: ApprovalStatus =
    rawStatus === 'Approved' ||
    rawStatus === 'Rejected' ||
    rawStatus === 'Suspended' ||
    rawStatus === 'Pending'
      ? rawStatus
      : 'Pending';

  return {
    id: String(row.id || ''),
    fullName: rawName || email.split('@')[0] || 'User',
    email,
    role,
    requestedRole,
    approvalStatus,
    rejectionReason:
      typeof row.rejection_reason === 'string' && row.rejection_reason.trim()
        ? row.rejection_reason.trim()
        : undefined,
    permissions: {
      canEditCustomers: role === 'Manager' ? true : Boolean(row.can_edit_customers ?? true),
      canEditProducts: role === 'Manager' ? true : Boolean(row.can_edit_products ?? false),
      canCancelBills: role === 'Manager' ? true : Boolean(row.can_cancel_bills ?? false),
    },
    createdAt: String(row.created_at || new Date().toISOString()),
    approvedAt: typeof row.approved_at === 'string' && row.approved_at ? row.approved_at : undefined,
    approvedBy: typeof row.approved_by === 'string' && row.approved_by ? row.approved_by : undefined,
  };
}

function mapNotificationRow(row: Record<string, unknown>): AppNotification {
  const rawType = String(row.notification_type || 'system');
  const validTypes: AppNotificationType[] = [
    'registration_request',
    'account_approved',
    'account_rejected',
    'account_suspended',
    'account_activated',
    'permissions_updated',
    'system',
  ];
  const notificationType = validTypes.includes(rawType as AppNotificationType)
    ? (rawType as AppNotificationType)
    : 'system';

  return {
    id: String(row.id || ''),
    recipientId: String(row.recipient_id || ''),
    actorId: typeof row.actor_id === 'string' && row.actor_id ? row.actor_id : undefined,
    title: String(row.title || 'Notification'),
    message: String(row.message || ''),
    notificationType,
    isRead: Boolean(row.is_read),
    metadata:
      row.metadata && typeof row.metadata === 'object'
        ? (row.metadata as Record<string, unknown>)
        : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

let managerProvisionState: {
  checked: boolean;
  provisioned: boolean;
  profileLinked: boolean;
  emailConfirmed: boolean;
  accountActive: boolean;
  passwordResetPerformed: boolean;
  loginVerified: boolean;
  managerRoleVerified: boolean;
  previousIssue: string;
  reason?: string;
} = {
  checked: false,
  provisioned: false,
  profileLinked: false,
  emailConfirmed: false,
  accountActive: false,
  passwordResetPerformed: false,
  loginVerified: false,
  managerRoleVerified: false,
  previousIssue: 'unchecked',
};

let provisionInFlight: Promise<{ provisioned: boolean; skipped?: string }> | null = null;

export function getManagerProvisionStatus(): {
  checked: boolean;
  provisioned: boolean;
  profileLinked: boolean;
  emailConfirmed: boolean;
  accountActive: boolean;
  passwordResetPerformed: boolean;
  loginVerified: boolean;
  managerRoleVerified: boolean;
  previousIssue: string;
  managerEmail: string;
} {
  return {
    checked: managerProvisionState.checked,
    provisioned: managerProvisionState.provisioned,
    profileLinked: managerProvisionState.profileLinked,
    emailConfirmed: managerProvisionState.emailConfirmed,
    accountActive: managerProvisionState.accountActive,
    passwordResetPerformed: managerProvisionState.passwordResetPerformed,
    loginVerified: managerProvisionState.loginVerified,
    managerRoleVerified: managerProvisionState.managerRoleVerified,
    previousIssue: managerProvisionState.previousIssue,
    managerEmail: getInitialManagerEmail(),
  };
}

interface FoundAuthUser {
  id: string;
  email?: string;
  emailConfirmedAt?: string | null;
  bannedUntil?: string | null;
}

async function findAuthUserByEmail(
  adminClient: SupabaseClient,
  targetEmail: string,
): Promise<FoundAuthUser | null> {
  const cleanTarget = normalizeEmail(targetEmail);
  let page = 1;
  const perPage = 200;
  while (page <= 10) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw error;
    }
    const users = data?.users || [];
    const found = users.find((u) => normalizeEmail(u.email || '') === cleanTarget);
    if (found) {
      return {
        id: found.id,
        email: found.email,
        emailConfirmedAt: found.email_confirmed_at ?? null,
        bannedUntil: (found as { banned_until?: string | null }).banned_until ?? null,
      };
    }
    if (users.length < perPage) break;
    page += 1;
  }
  return null;
}

async function testPasswordSignIn(
  email: string,
  password: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const testClient = createAnonSupabaseClient();
  const { data, error } = await testClient.auth.signInWithPassword({
    email,
    password,
  });
  if (data.session) {
    await testClient.auth.signOut().catch(() => undefined);
  }
  if (error || !data.user) {
    return { ok: false, errorMessage: error?.message || 'sign_in_failed' };
  }
  return { ok: true };
}

/**
 * Idempotently provisions and verifies the initial authorized Manager account (thiruceotg285@gmail.com)
 * reading INITIAL_MANAGER_PASSWORD strictly from server-side environment variables.
 * If the existing Manager account has a mismatched password or unconfirmed email, updates it in-place
 * using the Supabase Auth Admin API without changing the user ID or creating duplicates.
 * Never logs or returns passwords.
 */
export async function ensureInitialManagerProvisioned(
  forceRecheck = false,
): Promise<{
  provisioned: boolean;
  skipped?: string;
}> {
  if (
    !forceRecheck &&
    managerProvisionState.checked &&
    managerProvisionState.provisioned &&
    managerProvisionState.profileLinked &&
    managerProvisionState.loginVerified
  ) {
    return { provisioned: true };
  }

  if (provisionInFlight) {
    return provisionInFlight;
  }

  provisionInFlight = runInitialManagerProvisioning().finally(() => {
    provisionInFlight = null;
  });
  return provisionInFlight;
}

async function runInitialManagerProvisioning(): Promise<{
  provisioned: boolean;
  skipped?: string;
}> {
  const adminClient = createAdminSupabaseClient();
  const managerEmail = getInitialManagerEmail();
  const managerPassword = (process.env.INITIAL_MANAGER_PASSWORD || '').trim();

  if (!adminClient) {
    managerProvisionState = {
      ...managerProvisionState,
      checked: true,
      provisioned: false,
      profileLinked: false,
      loginVerified: false,
      previousIssue: 'service_role_missing',
      reason: 'SUPABASE_SERVICE_ROLE_KEY not configured',
    };
    return { provisioned: false, skipped: 'SUPABASE_SERVICE_ROLE_KEY not configured' };
  }

  try {
    let existingUser = await findAuthUserByEmail(adminClient, managerEmail);
    let createdNew = false;

    if (!existingUser) {
      if (!managerPassword) {
        managerProvisionState = {
          ...managerProvisionState,
          checked: true,
          provisioned: false,
          profileLinked: false,
          loginVerified: false,
          previousIssue: 'password_env_missing',
          reason: 'INITIAL_MANAGER_PASSWORD not configured',
        };
        return { provisioned: false, skipped: 'INITIAL_MANAGER_PASSWORD not configured' };
      }

      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email: managerEmail,
        password: managerPassword,
        email_confirm: true,
        user_metadata: {
          full_name: 'SharuKhan',
          requested_role: 'Manager',
        },
      });

      if (createError || !created.user) {
        // Race-safe fallback if another serverless instance created the user concurrently
        existingUser = await findAuthUserByEmail(adminClient, managerEmail);
        if (!existingUser) {
          throw createError || new Error('Failed to create initial Manager account.');
        }
      } else {
        createdNew = true;
        existingUser = {
          id: created.user.id,
          email: created.user.email,
          emailConfirmedAt: created.user.email_confirmed_at ?? new Date().toISOString(),
          bannedUntil: null,
        };
      }
    }

    // Ensure existing Manager account password, email confirmation, and active status match INITIAL_MANAGER_PASSWORD
    let emailConfirmed = Boolean(existingUser.emailConfirmedAt);
    const isBanned = Boolean(
      existingUser.bannedUntil && Date.parse(existingUser.bannedUntil) > Date.now(),
    );
    let accountActive = !isBanned;
    let passwordResetPerformed = false;
    let loginVerified = false;
    let previousIssue = createdNew ? 'created_new_manager' : 'none';

    if (managerPassword) {
      const initialCheck = await testPasswordSignIn(managerEmail, managerPassword);
      if (initialCheck.ok && emailConfirmed && accountActive) {
        loginVerified = true;
      } else {
        const issues: string[] = [];
        if (!emailConfirmed) issues.push('email_unconfirmed');
        if (isBanned) issues.push('account_banned');
        if (!initialCheck.ok) issues.push('password_mismatch');
        previousIssue = issues.join(',') || 'credentials_sync_needed';

        // Update EXISTING Auth user in-place (same user ID, no duplicate user created)
        const { data: updatedAuth, error: updateAuthErr } =
          await adminClient.auth.admin.updateUserById(existingUser.id, {
            password: managerPassword,
            email_confirm: true,
            ban_duration: 'none',
          });

        if (updateAuthErr) {
          console.error('Failed to sync initial Manager Auth credentials:', updateAuthErr.message);
        } else {
          passwordResetPerformed = true;
          emailConfirmed = Boolean(updatedAuth.user?.email_confirmed_at || true);
          accountActive = true;

          // Re-verify real password sign-in after updating credentials
          const postResetCheck = await testPasswordSignIn(managerEmail, managerPassword);
          loginVerified = postResetCheck.ok;
          if (!postResetCheck.ok) {
            console.error(
              'Manager post-reset login verification failed:',
              postResetCheck.errorMessage,
            );
          }
        }
      }
    } else {
      previousIssue = 'password_env_missing';
    }

    // Ensure profile row exists with Manager + Approved status (preserving existing full_name if customized)
    const nowIso = new Date().toISOString();
    const { data: existingProfile } = await adminClient
      .from('profiles')
      .select('id, full_name, display_name, approved_at')
      .eq('id', existingUser.id)
      .maybeSingle();

    const existingName = String(
      existingProfile?.full_name || existingProfile?.display_name || '',
    ).trim();
    const preservedName =
      existingName && existingName.toLowerCase() !== 'shop manager' ? existingName : 'SharuKhan';

    const { data: syncedProfile, error: profileError } = await adminClient
      .from('profiles')
      .upsert(
        {
          id: existingUser.id,
          email: managerEmail,
          display_name: preservedName,
          full_name: preservedName,
          role: 'Manager',
          requested_role: 'Manager',
          approval_status: 'Approved',
          can_edit_customers: true,
          can_edit_products: true,
          can_cancel_bills: true,
          approved_at: existingProfile?.approved_at || nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'id' },
      )
      .select('id, role, approval_status')
      .maybeSingle();

    if (profileError) {
      if (!isMissingRbacSchemaError(profileError)) {
        console.error('Initial Manager profile sync warning:', profileError.message);
      }
      managerProvisionState = {
        checked: true,
        provisioned: true,
        profileLinked: false,
        emailConfirmed,
        accountActive,
        passwordResetPerformed,
        loginVerified,
        managerRoleVerified: false,
        previousIssue,
        reason: 'profile_table_or_columns_missing',
      };
      return { provisioned: true, skipped: 'profile_table_or_columns_missing' };
    }

    const managerRoleVerified = Boolean(
      syncedProfile &&
        syncedProfile.role === 'Manager' &&
        syncedProfile.approval_status === 'Approved',
    );

    managerProvisionState = {
      checked: true,
      provisioned: true,
      profileLinked: true,
      emailConfirmed,
      accountActive,
      passwordResetPerformed,
      loginVerified,
      managerRoleVerified,
      previousIssue,
    };
    return { provisioned: true };
  } catch (error) {
    console.error(
      'Initial Manager provisioning error:',
      error instanceof Error ? error.message : error,
    );
    managerProvisionState = {
      ...managerProvisionState,
      checked: true,
      provisioned: false,
      profileLinked: false,
      loginVerified: false,
      previousIssue: 'provisioning_error',
    };
    return { provisioned: false, skipped: 'provisioning_error' };
  }
}

async function notifyAllApprovedManagers(
  adminClient: SupabaseClient,
  payload: {
    actorId: string;
    title: string;
    message: string;
    notificationType: AppNotificationType;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const { data: managers, error: mgrError } = await adminClient
    .from('profiles')
    .select('id')
    .eq('role', 'Manager')
    .eq('approval_status', 'Approved');

  if (mgrError || !managers || managers.length === 0) {
    return;
  }

  const rows = managers.map((m) => ({
    recipient_id: m.id,
    actor_id: payload.actorId,
    title: payload.title,
    message: payload.message,
    notification_type: payload.notificationType,
    is_read: false,
    metadata: payload.metadata || {},
  }));

  const { error: insertErr } = await adminClient.from('app_notifications').insert(rows);
  if (insertErr && !isMissingRbacSchemaError(insertErr)) {
    console.error('Failed to insert manager notifications:', insertErr.message);
  }
}

export async function registerUserAccount(rawInput: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  requestedRole: string;
}): Promise<{
  ok: true;
  email: string;
  fullName: string;
  role: UserRole;
  requestedRole: UserRole;
  approvalStatus: ApprovalStatus;
  message: string;
}> {
  const validation = validateRegistrationInput(rawInput);
  if (!validation.valid || !validation.normalized) {
    throw new HttpError(400, validation.error || 'Invalid registration details.');
  }

  const { fullName, email, password, requestedRole } = validation.normalized;
  const assigned = resolveInitialSignupRoleAndStatus(requestedRole);
  const initialManagerEmail = getInitialManagerEmail();

  if (email === initialManagerEmail) {
    throw new HttpError(
      409,
      'This email is reserved for the authorized Manager account. Please sign in instead.',
    );
  }

  const adminClient = createAdminSupabaseClient();

  if (adminClient) {
    const existing = await findAuthUserByEmail(adminClient, email);
    if (existing) {
      throw new HttpError(409, 'An account with this email address already exists.');
    }

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        requested_role: assigned.requestedRole,
      },
    });

    if (createError || !created.user) {
      const msg = String(createError?.message || '').toLowerCase();
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        throw new HttpError(409, 'An account with this email address already exists.');
      }
      throw new HttpError(400, createError?.message || 'Unable to complete registration.');
    }

    const nowIso = new Date().toISOString();
    const { error: profileError } = await adminClient.from('profiles').upsert(
      {
        id: created.user.id,
        email,
        display_name: fullName,
        full_name: fullName,
        role: assigned.role, // ALWAYS 'Executive' on self-registration
        requested_role: assigned.requestedRole,
        approval_status: assigned.approvalStatus, // ALWAYS 'Pending'
        can_edit_customers: true,
        can_edit_products: false,
        can_cancel_bills: false,
        updated_at: nowIso,
      },
      { onConflict: 'id' },
    );

    if (profileError) {
      if (isMissingRbacSchemaError(profileError)) {
        throw new HttpError(
          500,
          'Role approval tables are not initialized yet. Run supabase/migrations/003_rbac_approval_notifications.sql in your Supabase SQL Editor.',
        );
      }
      console.error('Profile creation error during register:', profileError.message);
      throw new HttpError(500, 'Account created in Auth, but profile could not be saved.');
    }

    // Automatically notify all approved Managers
    await notifyAllApprovedManagers(adminClient, {
      actorId: created.user.id,
      title: `New ${assigned.requestedRole} Registration Request`,
      message: `${fullName} (${email}) registered requesting ${assigned.requestedRole} access.`,
      notificationType: 'registration_request',
      metadata: {
        applicantId: created.user.id,
        applicantName: fullName,
        applicantEmail: email,
        requestedRole: assigned.requestedRole,
      },
    });

    return {
      ok: true,
      email,
      fullName,
      role: assigned.role,
      requestedRole: assigned.requestedRole,
      approvalStatus: assigned.approvalStatus,
      message:
        assigned.requestedRole === 'Manager'
          ? 'Registration submitted! Manager access requires approval from an existing authorized Manager. Your account is waiting for Manager approval.'
          : 'Registration submitted! Your account is waiting for Manager approval.',
    };
  }

  // Fallback when SUPABASE_SERVICE_ROLE_KEY is not set: use standard Supabase signUp
  const anonClient = createAnonSupabaseClient();
  const { data: signedUp, error: signUpError } = await anonClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name: fullName,
        requested_role: assigned.requestedRole,
      },
    },
  });

  if (signUpError) {
    const msg = String(signUpError.message || '').toLowerCase();
    if (msg.includes('already') || msg.includes('registered')) {
      throw new HttpError(409, 'An account with this email address already exists.');
    }
    throw new HttpError(400, signUpError.message || 'Unable to complete registration.');
  }

  // Supabase obfuscates duplicate email signups with empty identities array when email confirm is enabled
  if (signedUp.user && Array.isArray(signedUp.user.identities) && signedUp.user.identities.length === 0) {
    throw new HttpError(409, 'An account with this email address already exists.');
  }

  return {
    ok: true,
    email,
    fullName,
    role: assigned.role,
    requestedRole: assigned.requestedRole,
    approvalStatus: assigned.approvalStatus,
    message: 'Registration submitted! Your account is waiting for Manager approval.',
  };
}

const PROFILE_CACHE_TTL_MS = 10_000;
const PROFILE_CACHE_MAX = 500;
const profileCache = new Map<string, { profile: UserProfile; expiresAt: number }>();

function cacheProfile(profile: UserProfile): UserProfile {
  if (profileCache.size >= PROFILE_CACHE_MAX) {
    const oldestKey = profileCache.keys().next().value;
    if (oldestKey) profileCache.delete(oldestKey);
  }
  profileCache.set(profile.id, { profile, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
  return profile;
}

export function invalidateCachedProfile(userId: string): void {
  profileCache.delete(userId);
}

export async function getOrSyncUserProfile(
  user: AuthenticatedUser,
  options?: { bypassCache?: boolean },
): Promise<UserProfile> {
  if (!options?.bypassCache) {
    const hit = profileCache.get(user.id);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.profile;
    }
    if (hit) profileCache.delete(user.id);
  }

  const adminClient = createAdminSupabaseClient();
  const client = adminClient || createUserScopedSupabaseClient(user.accessToken);
  const cleanEmail = normalizeEmail(user.email);
  const initialManagerEmail = getInitialManagerEmail();
  const isInitialManagerEmail = cleanEmail !== '' && cleanEmail === initialManagerEmail;

  const { data: existing, error } = await client
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    if (isMissingRbacSchemaError(error)) {
      throw new HttpError(
        500,
        'Role approval schema is not initialized yet. Run supabase/migrations/003_rbac_approval_notifications.sql in your Supabase SQL Editor.',
        'SCHEMA_MISSING',
      );
    }
    if (isTimeoutOrUpstreamError(error)) {
      throw new HttpError(
        504,
        'Supabase database timed out while checking your account profile. Please wait a moment and click Retry.',
        'SUPABASE_TIMEOUT',
      );
    }
    throw new HttpError(500, 'Unable to load user profile.');
  }

  if (!existing) {
    const fullName = (user.name || cleanEmail.split('@')[0] || 'User').trim();
    const nowIso = new Date().toISOString();
    const insertPayload: Record<string, unknown> =
      isInitialManagerEmail && adminClient
        ? {
            id: user.id,
            email: cleanEmail,
            display_name: fullName,
            full_name: fullName,
            role: 'Manager',
            requested_role: 'Manager',
            approval_status: 'Approved',
            can_edit_customers: true,
            can_edit_products: true,
            can_cancel_bills: true,
            approved_at: nowIso,
            updated_at: nowIso,
          }
        : {
            id: user.id,
            email: cleanEmail,
            display_name: fullName,
            full_name: fullName,
            role: 'Executive',
            requested_role: 'Executive',
            approval_status: 'Pending',
            can_edit_customers: true,
            can_edit_products: false,
            can_cancel_bills: false,
            approved_at: null,
            updated_at: nowIso,
          };

    const { data: created, error: insertError } = await client
      .from('profiles')
      .upsert(insertPayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (insertError || !created) {
      if (isMissingRbacSchemaError(insertError)) {
        throw new HttpError(
          500,
          'Role approval schema is not initialized yet. Run supabase/migrations/003_rbac_approval_notifications.sql in your Supabase SQL Editor.',
          'SCHEMA_MISSING',
        );
      }
      throw new HttpError(500, 'Unable to initialize user profile.');
    }
    return mapProfileRow(created as Record<string, unknown>);
  }

  // Idempotently ensure the designated initial Manager email stays Manager + Approved
  if (
    isInitialManagerEmail &&
    adminClient &&
    (existing.role !== 'Manager' || existing.approval_status !== 'Approved')
  ) {
    const nowIso = new Date().toISOString();
    const { data: promoted } = await adminClient
      .from('profiles')
      .update({
        role: 'Manager',
        requested_role: 'Manager',
        approval_status: 'Approved',
        can_edit_customers: true,
        can_edit_products: true,
        can_cancel_bills: true,
        approved_at: existing.approved_at || nowIso,
        updated_at: nowIso,
      })
      .eq('id', user.id)
      .select('*')
      .maybeSingle();

    if (promoted) {
      return cacheProfile(mapProfileRow(promoted as Record<string, unknown>));
    }
  }

  const mapped = mapProfileRow(existing as Record<string, unknown>);
  if (
    isInitialManagerEmail &&
    (!mapped.fullName.trim() || mapped.fullName.trim().toLowerCase() === 'shop manager')
  ) {
    mapped.fullName = 'SharuKhan';
    if (adminClient) {
      void adminClient
        .from('profiles')
        .update({
          full_name: 'SharuKhan',
          display_name: 'SharuKhan',
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id)
        .then(
          () => undefined,
          () => undefined,
        );
    }
  }
  return cacheProfile(mapped);
}

export async function listRegistrationProfiles(
  managerUser: AuthenticatedUser,
  statusFilter = 'all',
): Promise<{
  profiles: UserProfile[];
  counts: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    suspended: number;
  };
}> {
  const adminClient = createAdminSupabaseClient();
  const client = adminClient || createUserScopedSupabaseClient(managerUser.accessToken);

  const { data, error } = await client
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingRbacSchemaError(error)) {
      throw new HttpError(
        500,
        'Run supabase/migrations/003_rbac_approval_notifications.sql in your Supabase SQL Editor.',
      );
    }
    throw new HttpError(500, 'Failed to load registration requests.');
  }

  const all = (data || []).map((row) => mapProfileRow(row as Record<string, unknown>));
  const counts = {
    total: all.length,
    pending: all.filter((p) => p.approvalStatus === 'Pending').length,
    approved: all.filter((p) => p.approvalStatus === 'Approved').length,
    rejected: all.filter((p) => p.approvalStatus === 'Rejected').length,
    suspended: all.filter((p) => p.approvalStatus === 'Suspended').length,
  };

  const validStatuses = new Set(['Pending', 'Approved', 'Rejected', 'Suspended']);
  const profiles = validStatuses.has(statusFilter)
    ? all.filter((p) => p.approvalStatus === statusFilter)
    : all;

  return { profiles, counts };
}

export async function reviewRegistrationProfile(
  managerUser: AuthenticatedUser,
  managerProfile: UserProfile,
  input: {
    userId: string;
    action: RegistrationReviewAction;
    grantRole?: UserRole;
    reason?: string;
    permissions?: {
      canEditCustomers?: boolean;
      canEditProducts?: boolean;
      canCancelBills?: boolean;
    };
  },
): Promise<UserProfile> {
  const targetId = String(input.userId || '').trim();
  if (!targetId) {
    throw new HttpError(400, 'Target user ID is required.');
  }
  if (targetId === managerUser.id) {
    throw new HttpError(400, 'You cannot modify your own role, approval status, or suspension state.');
  }

  const adminClient = createAdminSupabaseClient();
  const client = adminClient || createUserScopedSupabaseClient(managerUser.accessToken);

  const { data: targetRow, error: fetchError } = await client
    .from('profiles')
    .select('*')
    .eq('id', targetId)
    .maybeSingle();

  if (fetchError || !targetRow) {
    throw new HttpError(404, 'Employee account not found.');
  }

  const target = mapProfileRow(targetRow as Record<string, unknown>);
  const nowIso = new Date().toISOString();
  const cleanReason = String(input.reason || '').trim().slice(0, 300) || null;

  let updateFields: Record<string, unknown> = { updated_at: nowIso };
  let notifTitle = '';
  let notifMessage = '';
  let notifType: AppNotificationType = 'system';

  if (input.action === 'approve') {
    const finalRole: UserRole =
      input.grantRole === 'Manager' ? 'Manager' : 'Executive';
    updateFields = {
      ...updateFields,
      role: finalRole,
      approval_status: 'Approved',
      rejection_reason: null,
      approved_at: nowIso,
      approved_by: managerUser.id,
      can_edit_customers:
        finalRole === 'Manager'
          ? true
          : input.permissions?.canEditCustomers ?? target.permissions.canEditCustomers,
      can_edit_products:
        finalRole === 'Manager'
          ? true
          : input.permissions?.canEditProducts ?? target.permissions.canEditProducts,
      can_cancel_bills:
        finalRole === 'Manager'
          ? true
          : input.permissions?.canCancelBills ?? target.permissions.canCancelBills,
    };
    notifTitle = 'Account Approved';
    notifMessage = `Your account has been approved by ${managerProfile.fullName} as ${finalRole}. You can now access the billing dashboard.`;
    notifType = 'account_approved';
  } else if (input.action === 'reject') {
    updateFields = {
      ...updateFields,
      approval_status: 'Rejected',
      rejection_reason: cleanReason,
      approved_at: null,
      approved_by: managerUser.id,
    };
    notifTitle = 'Registration Rejected';
    notifMessage = cleanReason
      ? `Your registration request has been rejected. Reason: ${cleanReason}`
      : 'Your registration request has been rejected.';
    notifType = 'account_rejected';
  } else if (input.action === 'suspend') {
    updateFields = {
      ...updateFields,
      approval_status: 'Suspended',
      rejection_reason: cleanReason,
    };
    notifTitle = 'Account Suspended';
    notifMessage = cleanReason
      ? `Your account has been suspended by ${managerProfile.fullName}. Reason: ${cleanReason}`
      : `Your account has been suspended by ${managerProfile.fullName}.`;
    notifType = 'account_suspended';
  } else if (input.action === 'activate') {
    updateFields = {
      ...updateFields,
      approval_status: 'Approved',
      rejection_reason: null,
      approved_at: target.approvedAt || nowIso,
      approved_by: managerUser.id,
    };
    notifTitle = 'Account Activated';
    notifMessage = `Your account has been reactivated by ${managerProfile.fullName}.`;
    notifType = 'account_activated';
  } else if (input.action === 'update_permissions') {
    updateFields = {
      ...updateFields,
      can_edit_customers:
        input.permissions?.canEditCustomers ?? target.permissions.canEditCustomers,
      can_edit_products:
        input.permissions?.canEditProducts ?? target.permissions.canEditProducts,
      can_cancel_bills:
        input.permissions?.canCancelBills ?? target.permissions.canCancelBills,
    };
    notifTitle = 'Permissions Updated';
    notifMessage = `Your billing permissions were updated by ${managerProfile.fullName}.`;
    notifType = 'permissions_updated';
  } else {
    throw new HttpError(400, 'Invalid action.');
  }

  const { data: updatedRow, error: updateError } = await client
    .from('profiles')
    .update(updateFields)
    .eq('id', targetId)
    .select('*')
    .single();

  if (updateError || !updatedRow) {
    throw new HttpError(500, updateError?.message || 'Failed to update employee status.');
  }

  // Send real-time notification to the employee
  const { error: notifErr } = await client.from('app_notifications').insert({
    recipient_id: targetId,
    actor_id: managerUser.id,
    title: notifTitle,
    message: notifMessage,
    notification_type: notifType,
    is_read: false,
    metadata: {
      action: input.action,
      byName: managerProfile.fullName,
      reason: cleanReason,
    },
  });
  if (notifErr && !isMissingRbacSchemaError(notifErr)) {
    console.error('Failed to notify employee:', notifErr.message);
  }

  const mapped = mapProfileRow(updatedRow as Record<string, unknown>);
  invalidateCachedProfile(mapped.id);
  return mapped;
}

export async function listUserNotifications(
  user: AuthenticatedUser,
): Promise<{ notifications: AppNotification[]; unreadCount: number }> {
  const client = createUserScopedSupabaseClient(user.accessToken);
  const { data, error } = await client
    .from('app_notifications')
    .select('*')
    .eq('recipient_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingRbacSchemaError(error)) {
      return { notifications: [], unreadCount: 0 };
    }
    throw new HttpError(500, 'Failed to load notifications.');
  }

  const notifications = (data || []).map((row) =>
    mapNotificationRow(row as Record<string, unknown>),
  );
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  return { notifications, unreadCount };
}

export async function markNotificationsRead(
  user: AuthenticatedUser,
  options: { ids?: string[]; markAll?: boolean },
): Promise<{ updated: number }> {
  const client = createUserScopedSupabaseClient(user.accessToken);

  if (options.markAll) {
    const { data, error } = await client
      .from('app_notifications')
      .update({ is_read: true })
      .eq('recipient_id', user.id)
      .eq('is_read', false)
      .select('id');

    if (error) {
      if (isMissingRbacSchemaError(error)) return { updated: 0 };
      throw new HttpError(500, 'Failed to mark notifications as read.');
    }
    return { updated: (data || []).length };
  }

  const cleanIds = (options.ids || [])
    .map((id) => String(id || '').trim())
    .filter((id) => id.length > 0)
    .slice(0, 100);

  if (cleanIds.length === 0) {
    return { updated: 0 };
  }

  const { data, error } = await client
    .from('app_notifications')
    .update({ is_read: true })
    .eq('recipient_id', user.id)
    .in('id', cleanIds)
    .select('id');

  if (error) {
    if (isMissingRbacSchemaError(error)) return { updated: 0 };
    throw new HttpError(500, 'Failed to mark notification as read.');
  }
  return { updated: (data || []).length };
}
