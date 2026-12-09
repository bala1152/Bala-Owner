import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  getCloudinaryStatus,
  handleCloudinaryDelete,
  handleCloudinarySign,
} from './api/_cloudinary.ts';
import {
  createOrUpdateStaffCode,
  extractClientIp,
  getStaffCodesStatus,
  loginWithAdminSecretCode,
  revokeStaffCode,
} from './src/lib/admin-secret-auth.ts';
import {
  ensureInitialManagerProvisioned,
  getManagerProvisionStatus,
  getOrSyncUserProfile,
  HttpError,
  listRegistrationProfiles,
  listUserNotifications,
  markNotificationsRead,
  registerUserAccount,
  reviewRegistrationProfile,
} from './src/lib/supabase-auth-admin.ts';
import { cancelUserBill, fetchUserTotalBills } from './src/lib/supabase-bills.ts';
import {
  getPublicSupabaseConfig,
  getSupabaseServerStatus,
  isTimeoutOrUpstreamError,
  SupabaseUpstreamError,
} from './src/lib/supabase-server.ts';
import {
  loadUserWorkspace,
  saveUserWorkspace,
  validateWorkspacePayload,
} from './src/lib/supabase-workspace.ts';
import {
  type AuthRequest,
  requireApprovedAuth,
  requireAuth,
  requireManager,
} from './src/middleware/auth.ts';
import type { RegistrationReviewAction, UserRole } from './src/types/auth.ts';
import { evaluateAccessGate, isApprovedManagerProfile } from './src/utils/rbac.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_REVIEW_ACTIONS = new Set<RegistrationReviewAction>([
  'approve',
  'reject',
  'suspend',
  'activate',
  'update_permissions',
]);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Idempotent initial Manager account provisioning on server startup
  void ensureInitialManagerProvisioned().then((res) => {
    if (res.provisioned) {
      console.log('Initial Manager account verified/provisioned.');
    } else if (res.skipped) {
      console.log(`Initial Manager provisioning skipped: ${res.skipped}`);
    }
  });

  app.get('/api/health', (_req, res) => {
    const cloudinary = getCloudinaryStatus();
    const supabase = getSupabaseServerStatus();
    const manager = getManagerProvisionStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      supabaseConfigured: supabase.configured,
      supabaseAdminConfigured: supabase.adminConfigured,
      initialManagerPasswordConfigured: supabase.initialManagerPasswordConfigured,
      initialManagerProvisioned: manager.provisioned,
      initialManagerProfileLinked: manager.profileLinked,
      initialManagerEmailConfirmed: manager.emailConfirmed,
      initialManagerAccountActive: manager.accountActive,
      initialManagerPasswordReset: manager.passwordResetPerformed,
      initialManagerLoginVerified: manager.loginVerified,
      initialManagerRoleVerified: manager.managerRoleVerified,
      initialManagerPreviousIssue: manager.previousIssue,
      cloudinaryConfigured: cloudinary.configured,
      cloudinaryFolder: cloudinary.rootFolder,
    });
  });

  // Public browser-safe Supabase config fallback (URL + anon/publishable key ONLY; never service role key)
  app.get('/api/config/supabase', (_req, res) => {
    const cfg = getPublicSupabaseConfig();
    res.setHeader(
      'Cache-Control',
      cfg.configured ? 'public, max-age=300, stale-while-revalidate=600' : 'no-store',
    );
    res.json({
      configured: cfg.configured,
      url: cfg.configured ? cfg.url : '',
      anonKey: cfg.configured ? cfg.anonKey : '',
    });
  });

  // Public registration (NEVER self-grants Manager role; always sets role='Executive', approval_status='Pending')
  app.post('/api/auth/register', async (req, res) => {
    if (!getSupabaseServerStatus().configured) {
      res.status(503).json({ error: 'Authentication service is not configured.' });
      return;
    }
    try {
      void ensureInitialManagerProvisioned();
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const result = await registerUserAccount({
        fullName: typeof body.fullName === 'string' ? body.fullName : '',
        email: typeof body.email === 'string' ? body.email : '',
        password: typeof body.password === 'string' ? body.password : '',
        confirmPassword: typeof body.confirmPassword === 'string' ? body.confirmPassword : '',
        requestedRole: typeof body.requestedRole === 'string' ? body.requestedRole : 'Executive',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      console.error('POST /api/auth/register failed:', error);
      res.status(500).json({ error: 'Unable to complete registration. Please try again.' });
    }
  });

  // Admin Login using Manager-created Staff Code only (rate-limited, scrypt-verified)
  app.post('/api/auth/admin-secret-login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!getSupabaseServerStatus().configured) {
      res.status(503).json({ error: 'Authentication service is not configured.' });
      return;
    }
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const secretNumber = typeof body.secretNumber === 'string' ? body.secretNumber : '';
      const clientIp = extractClientIp(req.headers, req.ip || req.socket?.remoteAddress);
      const session = await loginWithAdminSecretCode(secretNumber, clientIp);
      res.json({
        ok: true,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        staffName: session.staffName,
      });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
        res.status(504).json({
          error: 'Authentication service timed out. Please try again in a moment.',
          code: 'SUPABASE_TIMEOUT',
        });
        return;
      }
      console.error(
        'POST /api/auth/admin-secret-login failed:',
        error instanceof Error ? error.message : 'unknown',
      );
      res.status(500).json({ error: 'Unable to complete Admin login. Please try again.' });
    }
  });

  // Manager-only Staff Login Codes (used on Admin Login tab)
  app.get('/api/admin/secret-code', requireManager, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const status = await getStaffCodesStatus(req.user?.id);
      res.json(status);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
        res.status(504).json({ error: 'Supabase timed out. Please retry.' });
        return;
      }
      res.status(500).json({ error: 'Unable to load staff codes.' });
    }
  });

  app.post('/api/admin/secret-code', requireManager, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const secretNumber = typeof body.secretNumber === 'string' ? body.secretNumber : '';
      const staffName = typeof body.staffName === 'string' ? body.staffName : '';
      const staffId = typeof body.staffId === 'string' ? body.staffId : undefined;
      const result = await createOrUpdateStaffCode({
        secretNumber,
        staffName,
        staffId,
        createdBy: req.profile?.fullName || req.user?.email || 'Manager',
        managerUserId: req.user?.id,
      });
      res.json({ ok: true, ...result.status, created: result.created });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
        res.status(504).json({ error: 'Supabase timed out. Please retry.' });
        return;
      }
      res.status(500).json({ error: 'Unable to save staff code.' });
    }
  });

  app.delete('/api/admin/secret-code', requireManager, async (req: AuthRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const queryId = typeof req.query.id === 'string' ? req.query.id : '';
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const bodyId = typeof body.id === 'string' ? body.id : '';
      const status = await revokeStaffCode(queryId || bodyId || undefined, req.user?.id);
      res.json({ ok: true, ...status });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      res.status(500).json({ error: 'Unable to delete staff code.' });
    }
  });

  // Authenticated profile + access gate check (accessible to Pending/Rejected/Suspended so UI shows exact status)
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    const startedAt = Date.now();
    try {
      const profile = await getOrSyncUserProfile(req.user!, { bypassCache: true });
      const gate = evaluateAccessGate(profile);
      const isMgr = isApprovedManagerProfile(profile);

      const [notifRes, regRes] = await Promise.all([
        listUserNotifications(req.user!).catch(() => ({ notifications: [], unreadCount: 0 })),
        isMgr
          ? listRegistrationProfiles(req.user!, 'Pending').catch(() => null)
          : Promise.resolve(null),
      ]);

      console.info(
        `[api/auth/me] ok status=${profile.approvalStatus} role=${profile.role} ms=${Date.now() - startedAt}`,
      );

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        profile,
        accessAllowed: gate.allowed,
        gateMessage: gate.message,
        unreadNotifications: notifRes.unreadCount,
        pendingRequestsCount: regRes ? regRes.counts.pending : 0,
        notifications: notifRes.notifications,
      });
    } catch (error) {
      const elapsedMs = Date.now() - startedAt;
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      if (error instanceof SupabaseUpstreamError || isTimeoutOrUpstreamError(error)) {
        console.error(`[api/auth/me] timeout ms=${elapsedMs}`);
        res.status(504).json({
          error: 'Supabase database timed out while verifying your account. Please retry in a moment.',
          code: 'SUPABASE_TIMEOUT',
        });
        return;
      }
      console.error(`[api/auth/me] error ms=${elapsedMs}:`, error instanceof Error ? error.message : 'unknown');
      res.status(500).json({ error: 'Unable to load account profile.' });
    }
  });

  // Manager-only Registration Requests & Employee Management API
  app.get('/api/admin/registrations', requireManager, async (req: AuthRequest, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const result = await listRegistrationProfiles(req.user!, status);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      console.error('GET /api/admin/registrations failed:', error);
      res.status(500).json({ error: 'Failed to load registration requests.' });
    }
  });

  app.patch('/api/admin/registrations', requireManager, async (req: AuthRequest, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const userId = typeof body.userId === 'string' ? body.userId : '';
      const action = typeof body.action === 'string' ? body.action : '';
      if (!VALID_REVIEW_ACTIONS.has(action as RegistrationReviewAction)) {
        res.status(400).json({ error: 'Invalid review action.' });
        return;
      }
      const grantRole: UserRole | undefined =
        body.grantRole === 'Manager' || body.grantRole === 'Executive'
          ? body.grantRole
          : undefined;
      const reason = typeof body.reason === 'string' ? body.reason : undefined;
      const rawPerms =
        body.permissions && typeof body.permissions === 'object'
          ? (body.permissions as Record<string, unknown>)
          : undefined;

      const updated = await reviewRegistrationProfile(req.user!, req.profile!, {
        userId,
        action: action as RegistrationReviewAction,
        grantRole,
        reason,
        permissions: rawPerms
          ? {
              canEditCustomers:
                typeof rawPerms.canEditCustomers === 'boolean'
                  ? rawPerms.canEditCustomers
                  : undefined,
              canEditProducts:
                typeof rawPerms.canEditProducts === 'boolean'
                  ? rawPerms.canEditProducts
                  : undefined,
              canCancelBills:
                typeof rawPerms.canCancelBills === 'boolean' ? rawPerms.canCancelBills : undefined,
            }
          : undefined,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, profile: updated });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      console.error('PATCH /api/admin/registrations failed:', error);
      res.status(500).json({ error: 'Registration review failed.' });
    }
  });

  // Real-Time Account & Approval Notifications API
  app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await listUserNotifications(req.user!);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      console.error('GET /api/notifications failed:', error);
      res.status(500).json({ error: 'Failed to load notifications.' });
    }
  });

  app.patch('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const markAll = Boolean(body.markAll);
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is string => typeof x === 'string')
        : typeof body.id === 'string'
          ? [body.id]
          : [];
      const result = await markNotificationsRead(req.user!, { ids, markAll });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message, code: error.code });
        return;
      }
      console.error('PATCH /api/notifications failed:', error);
      res.status(500).json({ error: 'Failed to update notifications.' });
    }
  });

  // Protected Workspace routes (ONLY Approved accounts)
  app.get('/api/workspace', requireApprovedAuth, async (req: AuthRequest, res) => {
    try {
      const workspace = await loadUserWorkspace(req.user!);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ workspace });
    } catch (error) {
      console.error('GET /api/workspace failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load workspace.',
      });
    }
  });

  app.post('/api/workspace', requireApprovedAuth, async (req: AuthRequest, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const localSeed = validateWorkspacePayload(body.workspace ?? body);
      const workspace = await loadUserWorkspace(req.user!, localSeed);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ workspace });
    } catch (error) {
      console.error('POST /api/workspace failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to initialize workspace.',
      });
    }
  });

  app.put('/api/workspace', requireApprovedAuth, async (req: AuthRequest, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const valid = validateWorkspacePayload(body.workspace ?? body);
      if (!valid) {
        res.status(400).json({ error: 'Invalid workspace payload.' });
        return;
      }
      await saveUserWorkspace(req.user!.accessToken, valid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    } catch (error) {
      console.error('PUT /api/workspace failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to save workspace.',
      });
    }
  });

  // Protected Total Bills routes (ONLY Approved accounts; cancel requires Manager or canCancelBills)
  app.get('/api/bills', requireApprovedAuth, async (req: AuthRequest, res) => {
    try {
      const q = req.query;
      const result = await fetchUserTotalBills(req.user!, {
        q: typeof q.q === 'string' ? q.q : '',
        datePreset: typeof q.datePreset === 'string' ? q.datePreset : 'all',
        dateFrom: typeof q.dateFrom === 'string' ? q.dateFrom : undefined,
        dateTo: typeof q.dateTo === 'string' ? q.dateTo : undefined,
        paymentMethod: typeof q.paymentMethod === 'string' ? q.paymentMethod : 'all',
        status: typeof q.status === 'string' ? q.status : 'all',
        page: Number(q.page || 1),
        pageSize: Number(q.pageSize || 15),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (error) {
      console.error('GET /api/bills failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to load bills.',
      });
    }
  });

  app.patch('/api/bills', requireApprovedAuth, async (req: AuthRequest, res) => {
    try {
      if (req.profile!.role !== 'Manager' && !req.profile!.permissions.canCancelBills) {
        res.status(403).json({
          error: 'Forbidden: Only a Manager or authorized Executive can cancel bills.',
        });
        return;
      }
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const invoiceCode = typeof body.invoiceCode === 'string' ? body.invoiceCode : '';
      const cancelledBy =
        typeof body.cancelledBy === 'string' && body.cancelledBy.trim()
          ? body.cancelledBy
          : req.profile!.fullName;
      const reason = typeof body.reason === 'string' ? body.reason : undefined;
      if (!invoiceCode.trim()) {
        res.status(400).json({ error: 'Invoice number is required.' });
        return;
      }
      const updated = await cancelUserBill(req.user!, invoiceCode, cancelledBy, reason);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...updated });
    } catch (error) {
      console.error('PATCH /api/bills failed:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to cancel bill.',
      });
    }
  });

  // Protected Cloudinary routes (ONLY Approved accounts)
  app.post('/api/cloudinary/sign', requireApprovedAuth, (req: AuthRequest, res) => {
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = handleCloudinarySign(req.headers, body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  });

  app.post('/api/cloudinary/delete', requireApprovedAuth, async (req: AuthRequest, res) => {
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await handleCloudinaryDelete(req.headers, body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir, { maxAge: '1y', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      if (!fs.existsSync(indexHtml)) {
        res.status(404).send('Build output not found. Run npm run build first.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Sakthi Digital Flex server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
