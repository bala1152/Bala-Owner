export type CloudinaryScope = 'designs' | 'branding';

export interface CloudinaryTransformOptions {
  width?: number;
  height?: number;
  crop?: 'limit' | 'fill' | 'fit' | 'scale';
  quality?: 'auto' | number;
  format?: 'auto' | 'webp' | 'jpg' | 'png';
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

export interface SignedUploadPayload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  allowedFormats: string;
  maxFileSize: number;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const MAX_CLOUDINARY_BYTES = 10 * 1024 * 1024;

export function isSafeImageUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'res.cloudinary.com' || parsed.hostname.endsWith('.cloudinary.com'))
    );
  } catch {
    return false;
  }
}

export function getOptimizedCloudinaryUrl(
  url?: string | null,
  options: CloudinaryTransformOptions = {},
): string {
  if (!url || !isSafeImageUrl(url)) return '';
  if (url.startsWith('/assets/')) return url;

  const {
    width,
    height,
    crop = 'limit',
    quality = 'auto',
    format = 'auto',
  } = options;

  const transforms: string[] = [`f_${format}`, `q_${quality}`];
  if (width && width > 0) transforms.push(`w_${Math.round(width)}`);
  if (height && height > 0) transforms.push(`h_${Math.round(height)}`);
  if ((width || height) && crop) transforms.push(`c_${crop}`);

  const marker = '/image/upload/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;

  const prefix = url.slice(0, idx + marker.length);
  let rest = url.slice(idx + marker.length);
  // Strip any pre-existing single transform segment if present before version (v12345/)
  const versionMatch = rest.match(/^(?:[^/]+\/)?(v\d+\/.+)$/);
  if (versionMatch) {
    rest = versionMatch[1];
  }
  return `${prefix}${transforms.join(',')}/${rest}`;
}

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return 'Please select a JPG, PNG, WebP, or GIF image.';
  }
  if (file.size <= 0) {
    return 'Selected file is empty.';
  }
  if (file.size > MAX_CLOUDINARY_BYTES) {
    return 'Image must be 10 MB or smaller.';
  }
  return null;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function checkCloudinaryHealth(): Promise<{
  configured: boolean;
  folder: string;
}> {
  try {
    const resp = await fetch('/api/health', { cache: 'no-store' });
    if (!resp.ok) return { configured: false, folder: 'sakthi-digital-flex' };
    const data = (await resp.json()) as {
      cloudinaryConfigured?: boolean;
      cloudinaryFolder?: string;
    };
    return {
      configured: Boolean(data.cloudinaryConfigured),
      folder: data.cloudinaryFolder || 'sakthi-digital-flex',
    };
  } catch {
    return { configured: false, folder: 'sakthi-digital-flex' };
  }
}

async function getAuthHeaders(actionLabel: string): Promise<Record<string, string>> {
  const { supabase } = await import('../lib/supabase.ts');
  if (!supabase) {
    throw new Error(`Supabase authentication is not configured yet to ${actionLabel}.`);
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error(`Please sign in to ${actionLabel}.`);
  }
  return {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    Authorization: `Bearer ${token}`,
  };
}

export async function uploadImageToCloudinary(
  file: File,
  scope: CloudinaryScope = 'designs',
): Promise<CloudinaryUploadResult> {
  const validationError = validateImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const headers = await getAuthHeaders('upload images');
  const signResp = await fetch('/api/cloudinary/sign', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      scope,
      mimeType: file.type,
      fileSize: file.size,
    }),
  });

  const signData = (await signResp.json().catch(() => ({}))) as Partial<SignedUploadPayload> & {
    error?: string;
  };
  if (!signResp.ok || !signData.cloudName || !signData.apiKey || !signData.signature) {
    throw new Error(signData.error || 'Could not authorize image upload.');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('api_key', signData.apiKey);
  formData.append('timestamp', String(signData.timestamp));
  formData.append('signature', signData.signature);
  formData.append('folder', signData.folder || `sakthi-digital-flex/${scope}`);
  formData.append('allowed_formats', signData.allowedFormats || 'jpg,jpeg,png,webp,gif');

  const uploadResp = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(signData.cloudName)}/image/upload`,
    {
      method: 'POST',
      body: formData,
    },
  );

  const uploaded = (await uploadResp.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    width?: number;
    height?: number;
    format?: string;
    bytes?: number;
    error?: { message?: string };
  };

  if (!uploadResp.ok || !uploaded.secure_url || !uploaded.public_id) {
    throw new Error(uploaded.error?.message || 'Cloudinary upload failed.');
  }

  return {
    secureUrl: uploaded.secure_url,
    publicId: uploaded.public_id,
    width: uploaded.width || 0,
    height: uploaded.height || 0,
    format: uploaded.format || '',
    bytes: uploaded.bytes || file.size,
  };
}

export async function deleteCloudinaryImage(publicId?: string): Promise<boolean> {
  if (!publicId || !publicId.trim()) return false;
  try {
    const headers = await getAuthHeaders('delete images');
    const resp = await fetch('/api/cloudinary/delete', {
      method: 'POST',
      headers,
      body: JSON.stringify({ publicId: publicId.trim() }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
