import type { NextFunction, Request, Response } from 'express';
import { getSupabaseServerStatus, verifySupabaseAccessToken } from '../lib/supabase-server.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name?: string;
  accessToken: string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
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
    console.error('Error verifying Supabase session token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
  }
};
