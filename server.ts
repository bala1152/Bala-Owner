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
import { cancelUserBill, fetchUserTotalBills } from './src/lib/supabase-bills.ts';
import { getSupabaseServerStatus } from './src/lib/supabase-server.ts';
import {
  loadUserWorkspace,
  saveUserWorkspace,
  validateWorkspacePayload,
} from './src/lib/supabase-workspace.ts';
import { type AuthRequest, requireAuth } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const cloudinary = getCloudinaryStatus();
    const supabase = getSupabaseServerStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      supabaseConfigured: supabase.configured,
      cloudinaryConfigured: cloudinary.configured,
      cloudinaryFolder: cloudinary.rootFolder,
    });
  });

  app.get('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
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

  app.post('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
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

  app.put('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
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

  app.get('/api/bills', requireAuth, async (req: AuthRequest, res) => {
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

  app.patch('/api/bills', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const invoiceCode = typeof body.invoiceCode === 'string' ? body.invoiceCode : '';
      const cancelledBy = typeof body.cancelledBy === 'string' ? body.cancelledBy : '';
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

  app.post('/api/cloudinary/sign', requireAuth, (req: AuthRequest, res) => {
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = handleCloudinarySign(req.headers, body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  });

  app.post('/api/cloudinary/delete', requireAuth, async (req: AuthRequest, res) => {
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
