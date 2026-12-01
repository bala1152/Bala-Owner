import crypto from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  rootFolder: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

const ALLOWED_SCOPES = new Set(['designs', 'branding']);
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_FORMATS = 'jpg,jpeg,png,webp,gif';
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizeFolderName(raw: string | undefined): string {
  const cleaned = String(raw || 'sakthi-digital-flex')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9/_-]/g, '');
  return cleaned || 'sakthi-digital-flex';
}

export function getCloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
  const rootFolder = sanitizeFolderName(process.env.CLOUDINARY_FOLDER);

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }
  return { cloudName, apiKey, apiSecret, rootFolder };
}

export function getCloudinaryStatus(): { configured: boolean; rootFolder: string } {
  const cfg = getCloudinaryConfig();
  return {
    configured: cfg !== null,
    rootFolder: sanitizeFolderName(process.env.CLOUDINARY_FOLDER),
  };
}

export function signCloudinaryParams(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const serialized = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${String(params[k])}`)
    .join('&');
  return crypto.createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');
}

function headerValue(headers: IncomingHttpHeaders, name: string): string {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] || '';
  return typeof raw === 'string' ? raw : '';
}

export function verifySameOriginRequest(headers: IncomingHttpHeaders): string | null {
  const xrw = headerValue(headers, 'x-requested-with');
  if (xrw !== 'XMLHttpRequest') {
    return 'Missing required request header.';
  }
  const origin = headerValue(headers, 'origin');
  if (!origin) return null;

  let originHost = '';
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return 'Invalid request origin.';
  }

  const forwardedHost = headerValue(headers, 'x-forwarded-host').split(',')[0].trim().toLowerCase();
  const host = headerValue(headers, 'host').split(',')[0].trim().toLowerCase();
  const expectedHost = forwardedHost || host;

  if (expectedHost && originHost !== expectedHost) {
    return 'Cross-origin request rejected.';
  }
  return null;
}

export async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.length;
    if (total > 64 * 1024) {
      throw new Error('Request payload too large.');
    }
    chunks.push(buf);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function handleCloudinarySign(
  headers: IncomingHttpHeaders,
  body: Record<string, unknown>,
): ApiResult {
  const originErr = verifySameOriginRequest(headers);
  if (originErr) {
    return { status: 403, body: { error: originErr } };
  }

  const cfg = getCloudinaryConfig();
  if (!cfg) {
    return {
      status: 503,
      body: {
        error:
          'Cloudinary is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to your environment variables.',
      },
    };
  }

  const rawScope = typeof body.scope === 'string' ? body.scope.trim() : 'designs';
  const scope = ALLOWED_SCOPES.has(rawScope) ? rawScope : '';
  if (!scope) {
    return { status: 400, body: { error: 'Invalid upload scope.' } };
  }

  if (body.mimeType !== undefined) {
    const mime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return { status: 400, body: { error: 'Unsupported image format. Use JPG, PNG, WebP, or GIF.' } };
    }
  }

  if (body.fileSize !== undefined) {
    const size = typeof body.fileSize === 'number' ? body.fileSize : Number(body.fileSize);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_IMAGE_BYTES) {
      return { status: 400, body: { error: 'Image file size must be 10 MB or smaller.' } };
    }
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `${cfg.rootFolder}/${scope}`;
  const signParams: Record<string, string | number> = {
    allowed_formats: ALLOWED_FORMATS,
    folder,
    timestamp,
  };
  const signature = signCloudinaryParams(signParams, cfg.apiSecret);

  return {
    status: 200,
    body: {
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      timestamp,
      signature,
      folder,
      allowedFormats: ALLOWED_FORMATS,
      maxFileSize: MAX_IMAGE_BYTES,
    },
  };
}

export function isValidScopedPublicId(publicId: unknown, rootFolder: string): publicId is string {
  if (typeof publicId !== 'string') return false;
  const trimmed = publicId.trim();
  if (!trimmed || trimmed.length > 240) return false;
  if (trimmed.includes('..') || trimmed.startsWith('/')) return false;
  if (!/^[a-zA-Z0-9/_-]+$/.test(trimmed)) return false;
  return trimmed.startsWith(`${rootFolder}/`);
}

export async function handleCloudinaryDelete(
  headers: IncomingHttpHeaders,
  body: Record<string, unknown>,
): Promise<ApiResult> {
  const originErr = verifySameOriginRequest(headers);
  if (originErr) {
    return { status: 403, body: { error: originErr } };
  }

  const cfg = getCloudinaryConfig();
  if (!cfg) {
    return {
      status: 503,
      body: {
        error:
          'Cloudinary is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to your environment variables.',
      },
    };
  }

  const rawPublicId = body.publicId;
  if (!isValidScopedPublicId(rawPublicId, cfg.rootFolder)) {
    return {
      status: 400,
      body: { error: 'Invalid Cloudinary public ID for this application folder.' },
    };
  }

  const publicId = rawPublicId.trim();
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams(
    {
      invalidate: 'true',
      public_id: publicId,
      timestamp,
    },
    cfg.apiSecret,
  );

  const form = new URLSearchParams({
    public_id: publicId,
    timestamp: String(timestamp),
    api_key: cfg.apiKey,
    signature,
    invalidate: 'true',
  });

  try {
    const resp = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/destroy`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
    );
    const data = (await resp.json()) as { result?: string; error?: { message?: string } };
    if (!resp.ok || data.error) {
      return {
        status: 502,
        body: { error: data.error?.message || 'Cloudinary failed to delete image.' },
      };
    }
    return { status: 200, body: { ok: true, result: data.result || 'ok' } };
  } catch {
    return { status: 502, body: { error: 'Unable to reach Cloudinary service.' } };
  }
}
