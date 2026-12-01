import assert from 'node:assert/strict';
import test from 'node:test';
import {
  handleCloudinarySign,
  isValidScopedPublicId,
  signCloudinaryParams,
} from '../../api/_cloudinary.ts';
import {
  getOptimizedCloudinaryUrl,
  isSafeImageUrl,
  MAX_CLOUDINARY_BYTES,
  validateImageFile,
} from './cloudinary.ts';

test('isSafeImageUrl permits HTTPS Cloudinary URLs and local assets while blocking unsafe schemes', () => {
  assert.equal(
    isSafeImageUrl('https://res.cloudinary.com/demo/image/upload/v1700000000/sakthi-digital-flex/designs/banner.jpg'),
    true,
  );
  assert.equal(isSafeImageUrl('/assets/shop/img_4_44257e08.jpeg'), true);
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImageUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeImageUrl('https://evil.example.com/payload.png'), false);
});

test('getOptimizedCloudinaryUrl injects f_auto,q_auto and dimensions cleanly', () => {
  const raw =
    'https://res.cloudinary.com/demo/image/upload/v1700000000/sakthi-digital-flex/designs/sample.png';
  assert.equal(
    getOptimizedCloudinaryUrl(raw, { width: 240, height: 180, crop: 'fill' }),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_240,h_180,c_fill/v1700000000/sakthi-digital-flex/designs/sample.png',
  );
  // Replaces existing transform segment cleanly without duplication
  assert.equal(
    getOptimizedCloudinaryUrl(
      'https://res.cloudinary.com/demo/image/upload/w_100/v1700000000/sakthi-digital-flex/designs/sample.png',
      { width: 1200, crop: 'limit' },
    ),
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_1200,c_limit/v1700000000/sakthi-digital-flex/designs/sample.png',
  );
  assert.equal(getOptimizedCloudinaryUrl('javascript:alert(1)'), '');
});

test('validateImageFile enforces allowed raster MIME types and max size', () => {
  const okFile = new File([new Uint8Array([1, 2, 3])], 'board.png', { type: 'image/png' });
  assert.equal(validateImageFile(okFile), null);

  const badMime = new File([new Uint8Array([1, 2, 3])], 'script.svg', { type: 'image/svg+xml' });
  assert.ok(validateImageFile(badMime));

  const emptyFile = new File([], 'empty.jpg', { type: 'image/jpeg' });
  assert.ok(validateImageFile(emptyFile));

  const oversized = {
    type: 'image/jpeg',
    size: MAX_CLOUDINARY_BYTES + 1,
  } as unknown as File;
  assert.ok(validateImageFile(oversized));
});

test('server Cloudinary helpers enforce origin, scope, signature, and folder confinement', () => {
  const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
  const prevKey = process.env.CLOUDINARY_API_KEY;
  const prevSecret = process.env.CLOUDINARY_API_SECRET;
  const prevFolder = process.env.CLOUDINARY_FOLDER;

  try {
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = '1234567890';
    process.env.CLOUDINARY_API_SECRET = 'super-secret-value';
    process.env.CLOUDINARY_FOLDER = 'sakthi-digital-flex';

    // Missing X-Requested-With rejected
    const missingHeader = handleCloudinarySign(
      { host: 'localhost:3000' },
      { scope: 'designs' },
    );
    assert.equal(missingHeader.status, 403);

    // Cross-origin rejected
    const badOrigin = handleCloudinarySign(
      {
        host: 'sakthi.vercel.app',
        origin: 'https://attacker.example',
        'x-requested-with': 'XMLHttpRequest',
      },
      { scope: 'designs' },
    );
    assert.equal(badOrigin.status, 403);

    // Invalid scope rejected
    const badScope = handleCloudinarySign(
      {
        host: 'sakthi.vercel.app',
        origin: 'https://sakthi.vercel.app',
        'x-requested-with': 'XMLHttpRequest',
      },
      { scope: '../escape' },
    );
    assert.equal(badScope.status, 400);

    // Valid request returns signed payload without apiSecret
    const valid = handleCloudinarySign(
      {
        host: 'sakthi.vercel.app',
        origin: 'https://sakthi.vercel.app',
        'x-requested-with': 'XMLHttpRequest',
      },
      { scope: 'designs', mimeType: 'image/png', fileSize: 2048 },
    );
    assert.equal(valid.status, 200);
    assert.equal(valid.body.cloudName, 'demo-cloud');
    assert.equal(valid.body.folder, 'sakthi-digital-flex/designs');
    assert.equal('apiSecret' in valid.body, false);
    const expectedSig = signCloudinaryParams(
      {
        allowed_formats: String(valid.body.allowedFormats),
        folder: String(valid.body.folder),
        timestamp: Number(valid.body.timestamp),
      },
      'super-secret-value',
    );
    assert.equal(valid.body.signature, expectedSig);

    // Folder confinement on deletion
    assert.equal(
      isValidScopedPublicId('sakthi-digital-flex/designs/abc_123', 'sakthi-digital-flex'),
      true,
    );
    assert.equal(
      isValidScopedPublicId('other-app/designs/abc_123', 'sakthi-digital-flex'),
      false,
    );
    assert.equal(
      isValidScopedPublicId('sakthi-digital-flex/../other', 'sakthi-digital-flex'),
      false,
    );
  } finally {
    process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
    process.env.CLOUDINARY_API_KEY = prevKey;
    process.env.CLOUDINARY_API_SECRET = prevSecret;
    process.env.CLOUDINARY_FOLDER = prevFolder;
  }
});
