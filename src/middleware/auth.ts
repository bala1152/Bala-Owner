import type { NextFunction, Request, Response } from 'express';
import { getOrSyncUserProfile, HttpError } from '../lib/supabase-auth-admin.ts';
import {
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
  verifySupabaseAccessToken,
} from '../lib/supabase-server.ts';
import type { UserProfile } from '../types/auth.ts';
import { evaluateAccessGate, isApprovedManagerProfile } from '../utils/rbac.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name?: string;
  accessToken: string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
  profile?: UserProfile;
}

/**
 * Checks the already-verified Supabase JWT `amr` claim.
 * Admin Login (staff code) sessions are minted via magiclink OTP (no `password` method),
 * whereas Manager sessions authenticate via email + password.
 */
export function isStaffCodeJwt(accessToken?: string): boolean {
  if (!accessToken) return false;
  try {
    const parts = accessToken.split('.');
    if (parts.length !== 3) return false;
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { amr?: Array<{ method?: string }> };
    if (!Array.isArray(payload.amr) || payload.amr.length === 0) return false;
    const methods = payload.amr.map((m) => String(m?.method || '').toLowerCase());
    return methods.includes('otp') && !methods.includes('password');
  } catch {
    return false;
  }
}

export async function verifyBearerHeader(authHeader?: string): Promise<AuthenticatedUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  const verified = await verifySupabaseAccessToken(token);
  if (!verified) return null;
  return {
    ...verified,
    accessToken: token,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!getSupabaseServerStatus().configured) {
    res.status(503).json({
      error: 'Authentication service is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.',
    });
    return;
  }

  try {
    const user = await verifyBearerHeader(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized: Missing or invalid session token' });
      return;
    }
    req.user = user;
    next();
  } catch (error) {
    if (error instanceof SupabaseUpstreamError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    if (isTimeoutOrUpstreamError(error)) {
      res.status(504).json({
        error: 'Supabase authentication service timed out. Please retry in a moment.',
        code: 'SUPABASE_TIMEOUT',
      });
      return;
    }
    console.error('Error verifying Supabase session token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
  }
};

/**
 * Verifies valid Supabase session AND enforces approval_status === 'Approved'.
 * Pending, Rejected, and Suspended accounts are blocked with 403 Forbidden.
 */
export const requireApprovedAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  await requireAuth(req, res, async () => {
    try {
      const profile = await getOrSyncUserProfile(req.user!);
      const decision = evaluateAccessGate(profile);
      if (!decision.allowed) {
        res.status(403).json({
          error: decision.message,
          approvalStatus: decision.status,
          code: `ACCOUNT_${decision.status.toUpperCase()}`,
        });
        return;
      }
      req.profile = profile;
      next();
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
        res.status(504).json({
          error: 'Database service timed out while checking your account status. Please retry.',
          code: 'SUPABASE_TIMEOUT',
        });
        return;
      }
      console.error('Approval gate check failed:', error);
      res.status(500).json({ error: 'Failed to verify account approval status.' });
    }
  });
};

/**
 * Verifies valid Supabase session AND Approved Manager role.
 */
export const requireManager = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  await requireApprovedAuth(req, res, () => {
    if (!isApprovedManagerProfile(req.profile) || isStaffCodeJwt(req.user?.accessToken)) {
      res.status(403).json({
        error: 'Forbidden: Only authorized Managers can perform this action.',
        code: 'MANAGER_REQUIRED',
      });
      return;
    }
    next();
  });
};
