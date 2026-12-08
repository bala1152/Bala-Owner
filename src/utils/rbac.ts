import type { ApprovalStatus, UserProfile, UserRole } from '../types/auth.ts';

export const DEFAULT_INITIAL_MANAGER_EMAIL = 'thiruceotg285@gmail.com';

export interface RegistrationValidationInput {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  requestedRole: string;
}

export interface RegistrationValidationResult {
  valid: boolean;
  error?: string;
  normalized?: {
    fullName: string;
    email: string;
    password: string;
    requestedRole: UserRole;
  };
}

export function normalizeEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function validateRegistrationInput(
  input: RegistrationValidationInput,
): RegistrationValidationResult {
  const fullName = String(input.fullName || '').trim();
  const email = normalizeEmail(input.email);
  const password = String(input.password || '');
  const confirmPassword = String(input.confirmPassword || '');
  const requestedRole: UserRole = input.requestedRole === 'Manager' ? 'Manager' : 'Executive';

  if (fullName.length < 2) {
    return { valid: false, error: 'Full name must be at least 2 characters.' };
  }
  if (fullName.length > 120) {
    return { valid: false, error: 'Full name must be under 120 characters.' };
  }
  if (!email || !isValidEmail(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (password.length < 6) {
    return { valid: false, error: 'Password must be at least 6 characters.' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password must be under 128 characters.' };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: 'Passwords do not match.' };
  }
  if (input.requestedRole !== 'Manager' && input.requestedRole !== 'Executive') {
    return { valid: false, error: 'Please select a valid role (Manager or Executive).' };
  }

  return {
    valid: true,
    normalized: {
      fullName,
      email,
      password,
      requestedRole,
    },
  };
}

/**
 * Self-registration NEVER grants Manager privileges.
 * Even when a user requests 'Manager', their assigned role starts as 'Executive'
 * with approval_status 'Pending' until an existing authorized Manager approves.
 */
export function resolveInitialSignupRoleAndStatus(requestedRole: UserRole): {
  role: UserRole;
  requestedRole: UserRole;
  approvalStatus: ApprovalStatus;
} {
  return {
    role: 'Executive',
    requestedRole: requestedRole === 'Manager' ? 'Manager' : 'Executive',
    approvalStatus: 'Pending',
  };
}

export interface AccessGateDecision {
  allowed: boolean;
  status: ApprovalStatus;
  title: string;
  message: string;
}

export function evaluateAccessGate(
  profile: Pick<UserProfile, 'role' | 'approvalStatus' | 'rejectionReason'>,
): AccessGateDecision {
  if (profile.approvalStatus === 'Approved') {
    return {
      allowed: true,
      status: 'Approved',
      title: 'Access Granted',
      message: '',
    };
  }
  if (profile.approvalStatus === 'Rejected') {
    return {
      allowed: false,
      status: 'Rejected',
      title: 'Registration Rejected',
      message: 'Your registration request has been rejected.',
    };
  }
  if (profile.approvalStatus === 'Suspended') {
    return {
      allowed: false,
      status: 'Suspended',
      title: 'Account Suspended',
      message: 'Your account has been suspended. Please contact your Manager.',
    };
  }
  return {
    allowed: false,
    status: 'Pending',
    title: 'Approval Pending',
    message: 'Your account is waiting for Manager approval.',
  };
}

export function isApprovedManagerProfile(
  profile: Pick<UserProfile, 'role' | 'approvalStatus'> | null | undefined,
): boolean {
  return Boolean(profile && profile.role === 'Manager' && profile.approvalStatus === 'Approved');
}

export const MANAGER_ONLY_PAGES = ['registrations', 'staff', 'settings', 'trash'] as const;

export function canAccessPage(
  pageId: string,
  profile: Pick<UserProfile, 'role' | 'approvalStatus'> | null | undefined,
): boolean {
  if (!profile || profile.approvalStatus !== 'Approved') return false;
  if (profile.role === 'Manager') return true;
  return !(MANAGER_ONLY_PAGES as readonly string[]).includes(pageId);
}
